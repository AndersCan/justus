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
import { keepPicture, nalLengthBytes } from "./keep-picture";
import type { TrackSteps } from "./run-together";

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
  const { source, range, origin } = options;
  const canKeep = options.maxFps ? createFrameCap(options.maxFps) : () => true;
  for await (const sample of readFrames(options)) {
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

async function* readFrames(options: EncodePictureOptions): AsyncGenerator<VideoSample> {
  const { track, range } = options;
  const samples = new VideoSampleSink(track).samples(range.start, range.end);
  try {
    while (true) {
      const next = await samples.next().catch(rethrowDecodeError);
      if (next.done) {
        return;
      }
      yield next.value;
    }
  } finally {
    await samples.return(undefined);
  }
}

export interface CopyPictureOptions {
  track: InputVideoTrack;
  source: EncodedVideoPacketSource;
  origin: number;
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
    yield timestamp;
  }
  source.close();
}

function rethrowDecodeError(error: unknown): never {
  throw isCodecTakenBack(error) ? new EncoderError("interrupted", String(error)) : asRead(error);
}

function asRead(error: unknown): unknown {
  const isDecodeError = error instanceof DOMException && error.name === "EncodingError";
  return isDecodeError ? new EncoderError("unreadable", String(error)) : error;
}

function rethrowEncodeError(error: unknown): never {
  if (isCodecTakenBack(error)) {
    throw new EncoderError("interrupted", String(error));
  }
  const isCodecError =
    error instanceof DOMException &&
    ["EncodingError", "NotSupportedError", "OperationError"].includes(error.name);
  throw isCodecError ? new EncoderError("cannot-encode", String(error)) : error;
}

/** A browser closes the codecs of a page that sat in the background. */
function isCodecTakenBack(error: unknown): boolean {
  return error instanceof DOMException && error.name === "QuotaExceededError";
}
