import {
  EncodedPacketSink,
  EncodedVideoPacketSource,
  VideoSampleSink,
  VideoSampleSource,
  type InputVideoTrack,
  type VideoSample,
} from "mediabunny";
import { EncoderError } from "../encoder-error";
import { createFrameCap } from "../picture/frame-cap";
import type { PaintFrame } from "../picture/frame-painter";
import type { ShownRange } from "../source/open-source";
import { readSamples, rethrowEncodeError } from "./codec-errors";
import { hasHole, keepPicture, nalLengthBytes } from "./keep-picture";
import type { TrackSteps } from "./run-together";

/** A decoder may paint over a hole in a picture without a word, so the data is looked at first. */
export async function requireWholePictures(
  track: InputVideoTrack,
  signal: AbortSignal,
): Promise<void> {
  const codec = await track.getCodec();
  const description = (await track.getDecoderConfig())?.description;
  // The data of other codecs may well hold a run of zeros.
  const hasUnits = codec === "avc" || codec === "hevc";
  if (!hasUnits || !description) {
    return;
  }
  const format = { lengthBytes: nalLengthBytes(description, codec), codec };
  for await (const packet of new EncodedPacketSink(track).packets()) {
    signal.throwIfAborted();
    if (hasHole(packet.data, format)) {
      throw new EncoderError("unreadable", "a hole in a picture");
    }
  }
}

export interface EncodePictureOptions {
  track: InputVideoTrack;
  source: VideoSampleSource;
  range: ShownRange;
  /** Taken off every time, so the output starts at zero. */
  origin: number;
  paint: PaintFrame;
  /** Set only when the source is faster. A slower one keeps every frame. */
  maxFps?: number;
}

export async function* encodePictureSteps(options: EncodePictureOptions): TrackSteps {
  const { track, source, range, origin } = options;
  const canKeep = options.maxFps ? createFrameCap(options.maxFps) : () => true;
  const samples = new VideoSampleSink(track).samples(range.start, range.end);
  for await (const sample of readSamples(samples)) {
    using frame = sample;
    // The frame on screen when the shown part starts may be older than that, and may last long.
    const timestamp = Math.max(frame.timestamp, range.start) - origin;
    if (isHidden(frame, range.start) || !canKeep(timestamp)) {
      continue;
    }
    using painted = options.paint({ sample: frame, timestamp });
    await source.add(painted).catch(rethrowEncodeError);
    yield timestamp;
  }
  source.close();
}

/** Shorter than any real frame: what rounded times can leave of a hidden one. */
const MIN_SHOWN_SECONDS = 0.005;

export function isHidden(
  frame: Pick<VideoSample, "timestamp" | "duration">,
  start: number,
): boolean {
  const end = frame.timestamp + frame.duration;
  return frame.timestamp < start && end < start + MIN_SHOWN_SECONDS;
}

export interface CopyPictureOptions {
  track: InputVideoTrack;
  source: EncodedVideoPacketSource;
  origin: number;
  onPiece(bytes: number): void;
}

/** Copies every packet, in the order they are decoded. */
export async function* copyPictureSteps(options: CopyPictureOptions): TrackSteps {
  const { track, source, origin } = options;
  const decoderConfig = (await track.getDecoderConfig()) ?? undefined;
  const lengthBytes = nalLengthBytes(decoderConfig?.description);
  for await (const packet of new EncodedPacketSink(track).packets()) {
    const timestamp = packet.timestamp - origin;
    const data = keepPicture(packet.data, lengthBytes);
    await source.add(packet.clone({ data, timestamp, sideData: {} }), { decoderConfig });
    options.onPiece(data.length);
    yield timestamp;
  }
  source.close();
}
