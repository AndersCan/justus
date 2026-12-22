import {
  AudioSampleSink,
  EncodedPacketSink,
  type AudioSampleSource,
  type EncodedAudioPacketSource,
  type InputAudioTrack,
} from "mediabunny";
import type { ShownRange } from "../source/open-source";
import type { TrackSteps } from "./run-together";

export interface SoundOptions<Source> {
  track: InputAudioTrack;
  source: Source;
  range: ShownRange;
  /** Taken off every time, so sound and picture stay together. */
  origin: number;
}

/** Copies the packets of the shown part. One that starts before it would play hidden sound. */
export async function* copySoundSteps(options: SoundOptions<EncodedAudioPacketSource>): TrackSteps {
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
    const timestamp = packet.timestamp - origin;
    await source.add(packet.clone({ timestamp }), { decoderConfig });
    yield timestamp;
  }
  source.close();
}

export async function* encodeSoundSteps(options: SoundOptions<AudioSampleSource>): TrackSteps {
  const { track, source, range, origin } = options;
  const start = Math.max(range.start, origin);
  for await (const sample of new AudioSampleSink(track).samples(start, range.end)) {
    using sound = sample;
    const timestamp = Math.max(0, sound.timestamp - origin);
    sound.setTimestamp(timestamp);
    await source.add(sound);
    yield timestamp;
  }
  source.close();
}
