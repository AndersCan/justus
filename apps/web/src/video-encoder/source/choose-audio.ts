export interface AudioTrackFacts {
  trackId: number;
  /** Such as "mp4a.40.2". Absent when the codec is unknown. */
  codec?: string;
  channels: number;
  hasPackets: boolean;
  canDecode: boolean;
}

export type AudioChoice<Track extends AudioTrackFacts> =
  | { kind: "none" }
  | { kind: "copy"; track: Track }
  | { kind: "encode"; track: Track }
  | { kind: "lost" };

export interface ChooseAudioInput<Track extends AudioTrackFacts> {
  /** The first track is the primary one. */
  tracks: readonly Track[];
  canEncodeAudio: boolean;
}

const COPYABLE_CODEC = "mp4a.40.2";
const COPYABLE_MAX_CHANNELS = 2;

export function chooseAudio<Track extends AudioTrackFacts>(
  input: ChooseAudioInput<Track>,
): AudioChoice<Track> {
  const candidates = input.tracks.filter((track) => track.hasPackets);
  if (candidates.length === 0) {
    return { kind: "none" };
  }
  const copyable = candidates.find(isCopyable);
  if (copyable) {
    return { kind: "copy", track: copyable };
  }
  const encodable = candidates.find((track) => canEncode(track, input.canEncodeAudio));
  if (encodable) {
    return { kind: "encode", track: encodable };
  }
  return { kind: "lost" };
}

function isCopyable(track: AudioTrackFacts): boolean {
  return track.codec === COPYABLE_CODEC && track.channels <= COPYABLE_MAX_CHANNELS;
}

function canEncode(track: AudioTrackFacts, canEncodeAudio: boolean): boolean {
  return track.canDecode && canEncodeAudio;
}
