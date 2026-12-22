import {
  BlobSource,
  Input,
  MATROSKA,
  MP4,
  QTFF,
  VideoSampleSink,
  WEBM,
  type InputAudioTrack,
  type InputTrack,
  type InputVideoTrack,
} from "mediabunny";
import { chooseAudio, type AudioChoice, type AudioTrackFacts } from "./choose-audio";
import { EncoderError } from "../encoder-error";
import { isCutWebm } from "./is-cut-webm";
import { readTrim, type TrackTrim } from "./read-trim";

/** What phones, cameras and screen recorders write. Each further format adds to the download. */
const FORMATS = [MP4, QTFF, WEBM, MATROSKA];

export interface SoundTrack extends AudioTrackFacts {
  track: InputAudioTrack;
}

/** The part of a track a player shows, on the shared clock of the file, in seconds. */
export interface ShownRange {
  start: number;
  end: number;
}

export interface OpenSource {
  input: Input;
  picture: InputVideoTrack;
  trims: Map<number, TrackTrim>;
}

export function openInput(file: Blob): Input {
  return new Input({ source: new BlobSource(file), formats: FORMATS });
}

/** The caller disposes `input`. */
export async function openSource(file: Blob): Promise<OpenSource> {
  const input = openInput(file);
  const readBytes = async (start: number, length: number) =>
    new Uint8Array(await file.slice(start, start + length).arrayBuffer());
  try {
    if (await isCutWebm(readBytes, { size: file.size })) {
      throw new EncoderError("unreadable", "the file ends early");
    }
    const picture = await input.getPrimaryVideoTrack();
    if (!picture) {
      throw new EncoderError("unsupported-source", "no video track");
    }
    return { input, picture, trims: await readTrim(readBytes, { size: file.size }) };
  } catch (error) {
    input.dispose();
    throw error;
  }
}

/** Decodes the first frame: an answer from the browser that it can decode is not proof. */
export async function decodeFirstColor(track: InputVideoTrack): Promise<VideoColorSpaceInit> {
  using first = await new VideoSampleSink(track).getSample(await track.getFirstTimestamp());
  if (!first) {
    throw new EncoderError("unsupported-source", "no frame");
  }
  const declared = await track.getColorSpace();
  // Some files say it is HDR only inside the video stream.
  return isHdr(declared) ? declared : first.colorSpace.toJSON();
}

export function isHdr(color: VideoColorSpaceInit): boolean {
  return ["pq", "hlg"].includes(String(color.transfer));
}

export async function chooseSound(
  input: Input,
  canEncodeAudio: boolean,
): Promise<AudioChoice<SoundTrack>> {
  const primary = await input.getPrimaryAudioTrack();
  const tracks = await input.getAudioTracks();
  const ordered = primary
    ? [primary, ...tracks.filter((track) => track.id !== primary.id)]
    : tracks;
  return chooseAudio({ tracks: await Promise.all(ordered.map(soundTrack)), canEncodeAudio });
}

async function soundTrack(track: InputAudioTrack): Promise<SoundTrack> {
  const codec = await track.getCodecParameterString();
  return {
    track,
    trackId: track.id,
    ...(codec ? { codec } : {}),
    channels: await track.getNumberOfChannels(),
    hasPackets: (await track.getFirstTimestampOrNull()) !== null,
    canDecode: await track.canDecode(),
  };
}

export function shownRange(track: InputTrack, trims: Map<number, TrackTrim>): ShownRange {
  const trim = trims.get(track.id);
  if (trim === "complex") {
    throw new EncoderError("unsupported-source", "more than one edit");
  }
  if (!trim) {
    return { start: 0, end: Infinity };
  }
  return {
    start: trim.delaySeconds,
    end: trim.delaySeconds + trim.endSeconds - trim.startSeconds,
  };
}
