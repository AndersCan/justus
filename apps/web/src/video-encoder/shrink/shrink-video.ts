import {
  AudioSampleSink,
  AudioSampleSource,
  EncodedAudioPacketSource,
  EncodedPacketSink,
  EncodedVideoPacketSource,
  VideoSampleSource,
  type InputTrack,
  type Output,
} from "mediabunny";
import { avcCodecString } from "../picture/avc-level";
import { checkOutput } from "./check-output";
import { EncoderError } from "../encoder-error";
import { clearSizeSlot } from "../mp4/clear-size-slot";
import { closeGap } from "../mp4/close-gap";
import { rethrowEncodeError } from "./codec-errors";
import { createFramePainter } from "../picture/frame-painter";
import { canConvertHdr } from "../picture/hdr-check";
import { makePoster } from "../picture/make-poster";
import {
  chooseSound,
  decodeFirstColor,
  openSource,
  shownRange,
  type OpenSource,
  type ShownRange,
  type SoundTrack,
} from "../source/open-source";
import { copyPictureSteps, encodePictureSteps, requireWholePictures } from "./picture-steps";
import { runTogether, type TrackSteps } from "./run-together";
import type { FinishedJob, ShrinkDevice, ShrinkJob } from "./shrink-job";
import { copySoundSteps, encodeSoundSteps } from "./sound-steps";
import { createVideoOutput } from "../mp4/video-output";

/** Sound that starts a moment before the picture is cut; a longer lead is kept. */
const MAX_CUT_SOUND_SECONDS = 0.1;
const MAX_SOUND_CHANNELS = 2;
const MAX_SOUND_RATE = 48_000;
const AAC_FRAME_SAMPLES = 1024;
/** Room in the index for more pieces than counted. */
const PACKET_MARGIN = 256;

type Sound = { kind: "copy" | "encode"; track: SoundTrack } | { kind: "none" };

interface Plan {
  job: ShrinkJob;
  device: ShrinkDevice;
  opened: OpenSource;
  output: Output;
  sound: Sound;
  origin: number;
}

export async function shrinkVideo(job: ShrinkJob, device: ShrinkDevice): Promise<FinishedJob> {
  const opened = await openSource(job.file);
  let output: Output | undefined;
  try {
    const sound = await planSound(job, { device, opened });
    if (job.args.mode === "encode" && job.item.hdr) {
      await requireHdrConversion(opened, device);
    }
    output = createVideoOutput(job.writer);
    const origin = await findOrigin(opened, sound);
    const plan: Plan = { job, device, opened, output, sound, origin };
    const encoder = await writeTracks(plan);
    await output.finalize().catch(rethrowEncodeError);
    clearSizeSlot(job.writer);
    closeGap(job.writer);
    job.writer.close();
    const finished = await job.readOutput();
    await checkOutput(finished, {
      lastPicture: await lastShown(opened, { track: opened.picture, origin }),
      ...(sound.kind === "none"
        ? {}
        : { lastSound: await lastShown(opened, { track: sound.track.track, origin }) }),
    });
    return { encoder, poster: await makePoster(finished, device) };
  } catch (error) {
    await output?.cancel().catch(() => undefined);
    throw error;
  } finally {
    opened.input.dispose();
  }
}

async function planSound(
  job: ShrinkJob,
  source: { device: ShrinkDevice; opened: OpenSource },
): Promise<Sound> {
  const canEncode = job.args.mode === "encode" && (await source.device.canEncodeAudio());
  const choice = await chooseSound(source.opened.input, canEncode);
  if (choice.kind === "lost") {
    throw new EncoderError("sound-would-be-lost");
  }
  return choice;
}

async function requireHdrConversion(opened: OpenSource, device: ShrinkDevice): Promise<void> {
  const colorSpace = await decodeFirstColor(opened.picture);
  if (!canConvertHdr(colorSpace, device)) {
    throw new EncoderError("cannot-convert-hdr");
  }
}

async function findOrigin(opened: OpenSource, sound: Sound): Promise<number> {
  const pictureStart = await firstShown(opened, opened.picture);
  if (sound.kind === "none") {
    return pictureStart;
  }
  const soundStart = await firstShown(opened, sound.track.track);
  return pictureStart - soundStart > MAX_CUT_SOUND_SECONDS ? soundStart : pictureStart;
}

async function firstShown(
  opened: OpenSource,
  track: Parameters<typeof shownRange>[0],
): Promise<number> {
  return Math.max(shownRange(track, opened.trims).start, await track.getFirstTimestamp());
}

interface LastShownOptions {
  track: InputTrack;
  origin: number;
}

/** When the last piece of a track starts in the output. How long it stays is up to the encoder. */
async function lastShown(opened: OpenSource, options: LastShownOptions): Promise<number> {
  const { track, origin } = options;
  const end = Math.min(shownRange(track, opened.trims).end, await track.computeDuration());
  const last = await new EncodedPacketSink(track).getPacket(end, { metadataOnly: true });
  return Math.min(end, last?.timestamp ?? end) - origin;
}

async function writeTracks(plan: Plan): Promise<string> {
  const { job, opened, output, sound, origin } = plan;
  const picture = await addPicture(plan);
  const tracks: TrackSteps[] = [picture.steps];
  if (sound.kind !== "none") {
    tracks.push(await addSound(plan, sound));
  }
  await output.start();
  const end = Math.min(
    shownRange(opened.picture, opened.trims).end,
    await opened.picture.computeDuration(),
  );
  await runTogether(tracks, {
    signal: job.signal,
    onSeconds: (seconds) => job.onProgress(Math.min(1, Math.max(0, seconds / (end - origin)))),
  });
  return picture.encoder;
}

async function addPicture(plan: Plan): Promise<{ steps: TrackSteps; encoder: string }> {
  const { job, device, opened, output, origin } = plan;
  const track = opened.picture;
  const packets = await track.computePacketStats();
  const maximumPacketCount = packets.packetCount + PACKET_MARGIN;
  if (job.args.mode === "remux") {
    await requireCopyable(plan);
    const source = new EncodedVideoPacketSource("avc");
    output.addVideoTrack(source, { rotation: await track.getRotation(), maximumPacketCount });
    return {
      steps: copyPictureSteps({ track, source, origin, onPiece: job.onPiece }),
      encoder: "remux",
    };
  }
  await requireWholePictures(track, job.signal);
  const { width, height, videoBitrate, keyframeSeconds, maxFps } = job.args;
  const isFaster = job.item.fps > maxFps;
  const codec = avcCodecString({
    width,
    height,
    bitrate: videoBitrate,
    framesPerSecond: isFaster ? maxFps : job.item.fps,
  });
  const source = new VideoSampleSource({
    codec: "avc",
    bitrate: videoBitrate,
    keyFrameInterval: keyframeSeconds,
    fullCodecString: codec,
    latencyMode: "quality",
    onEncodedPacket: (packet) => job.onPiece(packet.byteLength),
  });
  output.addVideoTrack(source, { maximumPacketCount });
  const steps = encodePictureSteps({
    track,
    source,
    origin,
    range: shownRange(track, opened.trims),
    paint: createFramePainter(device, { width, height }),
    ...(isFaster ? { maxFps } : {}),
  });
  return { steps, encoder: `webcodecs-${codec}` };
}

async function requireCopyable(plan: Plan): Promise<void> {
  const { job, opened } = plan;
  const isAvc = (await opened.picture.getCodec()) === "avc";
  const isMirrored = await opened.picture.getFlip();
  if (!isAvc || isMirrored || job.item.hasTrimEdit) {
    throw new EncoderError("unsupported-source", "cannot be copied as it is");
  }
}

async function addSound(plan: Plan, sound: Exclude<Sound, { kind: "none" }>): Promise<TrackSteps> {
  const { job, opened, output, origin } = plan;
  const { track } = sound.track;
  const range: ShownRange = shownRange(track, opened.trims);
  if (sound.kind === "copy") {
    const packets = await track.computePacketStats();
    const source = new EncodedAudioPacketSource("aac");
    output.addAudioTrack(source, { maximumPacketCount: packets.packetCount + PACKET_MARGIN });
    return copySoundSteps({ track, source, range, origin, onPiece: job.onPiece });
  }
  const sampleRate = Math.min(MAX_SOUND_RATE, await track.getSampleRate());
  const source = new AudioSampleSource({
    codec: "aac",
    bitrate: job.args.audioBitrate,
    transform: {
      numberOfChannels: Math.min(MAX_SOUND_CHANNELS, sound.track.channels),
      sampleRate,
    },
    onEncodedPacket: (packet) => job.onPiece(packet.byteLength),
  });
  const samples = (await track.computeDuration()) * sampleRate;
  const maximumPacketCount = Math.ceil(samples / AAC_FRAME_SAMPLES) + PACKET_MARGIN;
  output.addAudioTrack(source, { maximumPacketCount });
  return encodeSoundSteps({ sink: new AudioSampleSink(track), source, range, origin });
}
