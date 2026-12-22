import { isShorter, type PickedVideo, type PickedVideoItem } from "@justus/core";
import {
  EncodedPacketSink,
  MatroskaInputFormat,
  UnsupportedInputFormatError,
  type InputTrack,
  type InputVideoTrack,
} from "mediabunny";
import { EncoderError, toFailure } from "../encoder-error";
import { hashBlob } from "./hash-file";
import { decodeFirstColor, isHdr, openSource, shownRange, type OpenSource } from "./open-source";
import { filmedAt } from "./filmed-at";

export interface ProbeDevice {
  canEncodeVideo(size: { width: number; height: number }): Promise<boolean>;
}

export interface PickedFile {
  id: string;
  file: File;
}

const MS_PER_SECOND = 1000;
/** Hidden sound shorter than this is encoder padding, not a trim. */
const MAX_PADDING_SECONDS = 0.1;
/** Of a frame: a file may round its times, but a whole hidden frame is a trim. */
const MAX_HIDDEN_FRAME = 0.9;
const LONG_SIDE_SHARE = 16 / 9;

/** Reads the file itself, not its name or type: it must open and its first frame must decode. */
export async function probeSource(
  picked: PickedFile,
  device: ProbeDevice,
): Promise<PickedVideoItem> {
  const { id, file } = picked;
  try {
    return await probe(picked, device);
  } catch (error) {
    return { id, name: file.name, ...toFailure(error, { fileName: file.name }) };
  }
}

async function probe({ id, file }: PickedFile, device: ProbeDevice): Promise<PickedVideo> {
  const opened = await openSource(file).catch(rethrowUnreadable);
  try {
    const track = opened.picture;
    await requireWhole(opened);
    const { codec, hdr } = await requireDecodable(track);
    const width = await track.getDisplayWidth();
    const height = await track.getDisplayHeight();
    const stats = await track.computePacketStats();
    const takenAt = filmedAt(await opened.input.getMetadataTags());
    return {
      id,
      name: file.name,
      ...(takenAt ? { takenAt } : {}),
      bytes: file.size,
      durationMs: Math.round((await shownSeconds(opened)) * MS_PER_SECOND),
      width,
      height,
      rotation: await track.getRotation(),
      codec,
      fps: stats.averagePacketRate,
      bitrate: Math.round(stats.averageBitrate),
      hdr,
      ...(await soundFacts(opened)),
      keyframeGapMs: Math.round((await longestKeyframeGap(track)) * MS_PER_SECOND),
      hasTrimEdit: await isTrimmed(opened, MAX_HIDDEN_FRAME / stats.averagePacketRate),
      canEncode: {
        short720: await device.canEncodeVideo(scaledTo({ width, height }, 720)),
        short1080: await device.canEncodeVideo(scaledTo({ width, height }, 1080)),
      },
      // Last: it reads the whole file, which a refused video need not wait for.
      sha256: await hashBlob(file),
    };
  } finally {
    opened.input.dispose();
  }
}

function rethrowUnreadable(error: unknown): never {
  if (error instanceof EncoderError) {
    throw error;
  }
  // An intact file in a format we do not open, such as AVI.
  const isForeign = error instanceof UnsupportedInputFormatError;
  throw new EncoderError(isForeign ? "unsupported-source" : "unreadable", String(error));
}

/** A cut WebM still opens; its header has the whole length. A cut MP4 was refused when it was opened. */
async function requireWhole(opened: OpenSource): Promise<void> {
  const { input } = opened;
  if (!((await input.getFormat()) instanceof MatroskaInputFormat)) {
    return;
  }
  const promised = await input.getDurationFromMetadata();
  if (promised === null) {
    return;
  }
  const durationMs = (await input.computeDuration()) * MS_PER_SECOND;
  if (isShorter(durationMs, { promisedMs: promised * MS_PER_SECOND })) {
    throw new EncoderError("unreadable", "the file ends early");
  }
}

async function requireDecodable(
  track: InputVideoTrack,
): Promise<Pick<PickedVideo, "codec" | "hdr">> {
  const codec = await track.getCodecParameterString();
  if (!codec || !(await track.canDecode())) {
    throw new EncoderError("unsupported-source", `cannot decode ${codec ?? "an unknown codec"}`);
  }
  const color = await decodeFirstColor(track).catch((error: unknown) => {
    throw new EncoderError("unsupported-source", `first ${codec} frame: ${String(error)}`);
  });
  return { codec, hdr: isHdr(color) };
}

async function shownSeconds(opened: OpenSource): Promise<number> {
  const { picture, input, trims } = opened;
  const ends = [picture, ...(await input.getAudioTracks())].map(async (track) =>
    Math.min(shownRange(track, trims).end, await track.computeDuration()),
  );
  const start = Math.max(shownRange(picture, trims).start, await picture.getFirstTimestamp());
  return Math.max(...(await Promise.all(ends))) - start;
}

async function soundFacts(
  opened: OpenSource,
): Promise<Pick<PickedVideo, "audioCodec" | "audioChannels">> {
  const track = await opened.input.getPrimaryAudioTrack();
  if (!track || (await track.getFirstTimestampOrNull()) === null) {
    return {};
  }
  const audioCodec = (await track.getCodecParameterString()) ?? "unknown";
  return { audioCodec, audioChannels: await track.getNumberOfChannels() };
}

async function longestKeyframeGap(track: InputVideoTrack): Promise<number> {
  const sink = new EncodedPacketSink(track);
  const options = { metadataOnly: true };
  let longest = 0;
  let current = await sink.getFirstPacket(options);
  while (current) {
    const next = await sink.getNextKeyPacket(current, options);
    const end = next ? next.timestamp : await track.computeDuration();
    longest = Math.max(longest, end - current.timestamp);
    current = next;
  }
  return longest;
}

async function isTrimmed(opened: OpenSource, maxHiddenPicture: number): Promise<boolean> {
  const hiddenSeconds = async (track: InputTrack) => {
    const range = shownRange(track, opened.trims);
    const atStart = range.start - (await track.getFirstTimestamp());
    return Math.max(atStart, (await track.computeDuration()) - range.end);
  };
  if ((await hiddenSeconds(opened.picture)) > maxHiddenPicture) {
    return true;
  }
  const sounds = await Promise.all((await opened.input.getAudioTracks()).map(hiddenSeconds));
  return sounds.some((seconds) => seconds > MAX_PADDING_SECONDS);
}

/** The even size with this short side, in the shape of the source, never larger than it. */
function scaledTo(source: { width: number; height: number }, shortSide: number) {
  const { width, height } = source;
  const scale = Math.min(
    1,
    shortSide / Math.min(width, height),
    (shortSide * LONG_SIDE_SHARE) / Math.max(width, height),
  );
  const even = (length: number) => Math.max(2, 2 * Math.round((length * scale) / 2));
  return { width: even(width), height: even(height) };
}
