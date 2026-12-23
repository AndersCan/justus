import {
  EncodedPacketSink,
  type AudioSample,
  type AudioSampleSink,
  type AudioSampleSource,
  type EncodedAudioPacketSource,
  type InputAudioTrack,
} from "mediabunny";
import type { ShownRange } from "../source/open-source";
import { EncoderError } from "../encoder-error";
import { readSamples, rethrowEncodeError } from "./codec-errors";
import type { TrackSteps } from "./run-together";

interface SoundTimes {
  range: ShownRange;
  /** Taken off every time, so sound and picture stay together. */
  origin: number;
}

export interface CopySoundOptions extends SoundTimes {
  track: InputAudioTrack;
  source: EncodedAudioPacketSource;
  onPiece(bytes: number): void;
}

export interface EncodeSoundOptions extends SoundTimes {
  sink: Pick<AudioSampleSink, "samples">;
  source: Pick<AudioSampleSource, "add" | "close">;
}

/** Copies the packets of the shown part. One that starts before it would play hidden sound. */
export async function* copySoundSteps(options: CopySoundOptions): TrackSteps {
  const { track, source, range, origin } = options;
  const decoderConfig = (await track.getDecoderConfig()) ?? undefined;
  const start = Math.max(range.start, origin);
  for await (const packet of new EncodedPacketSink(track).packets()) {
    if (packet.timestamp >= range.end) {
      break;
    }
    if (packet.timestamp < start) {
      continue;
    }
    if (packet.data.length > 0 && packet.data.every((byte) => byte === 0)) {
      throw new EncoderError("unreadable", "a hole in the sound");
    }
    const timestamp = packet.timestamp - origin;
    await source.add(packet.clone({ timestamp }), { decoderConfig });
    options.onPiece(packet.byteLength);
    yield timestamp;
  }
  source.close();
}

/** Which frames of a decoded piece lie in the shown part: a piece can stick out at both ends. */
export function shownFrames(
  sound: Pick<AudioSample, "timestamp" | "sampleRate" | "numberOfFrames">,
  range: ShownRange,
): { first: number; end: number } {
  const frameAt = (seconds: number) => {
    const frame = Math.round((seconds - sound.timestamp) * sound.sampleRate);
    return Math.min(sound.numberOfFrames, Math.max(0, frame));
  };
  return { first: frameAt(range.start), end: frameAt(range.end) };
}

export async function* encodeSoundSteps(options: EncodeSoundOptions): TrackSteps {
  const { sink, source, range, origin } = options;
  const start = Math.max(range.start, origin);
  for await (const sample of readSamples(sink.samples(start, range.end))) {
    using sound = sample;
    const { first, end } = shownFrames(sound, { start, end: range.end });
    if (first >= end) {
      continue;
    }
    using shown = sound.trim(first, end);
    const timestamp = Math.max(0, shown.timestamp - origin);
    shown.setTimestamp(timestamp);
    await source.add(shown).catch(rethrowEncodeError);
    yield timestamp;
  }
  source.close();
}
