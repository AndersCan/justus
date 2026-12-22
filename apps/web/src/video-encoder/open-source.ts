import { ALL_FORMATS, BlobSource, Input, type InputTrack, type InputVideoTrack } from "mediabunny";
import { chooseAudio, type AudioChoice, type AudioTrackFacts } from "./choose-audio";
import { EncoderError } from "./encoder-error";
import { readTrim, type TrackTrim } from "./read-trim";
import type { InputAudioTrack } from "mediabunny";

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
  return new Input({ source: new BlobSource(file), formats: ALL_FORMATS });
}

/** The caller disposes `input`. */
export async function openSource(file: Blob): Promise<OpenSource> {
  const input = openInput(file);
  const picture = await input.getPrimaryVideoTrack();
  if (!picture) {
    input.dispose();
    throw new EncoderError("unsupported-source", "no video track");
  }
  const readBytes = async (start: number, length: number) =>
    new Uint8Array(await file.slice(start, start + length).arrayBuffer());
  return { input, picture, trims: await readTrim(readBytes, { size: file.size }) };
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
