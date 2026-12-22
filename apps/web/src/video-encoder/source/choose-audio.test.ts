import { describe, expect, it } from "vite-plus/test";
import { type AudioTrackFacts, chooseAudio } from "./choose-audio";

const aac: AudioTrackFacts = {
  trackId: 1,
  codec: "mp4a.40.2",
  channels: 2,
  hasPackets: true,
  canDecode: true,
};
const opus: AudioTrackFacts = {
  trackId: 1,
  codec: "opus",
  channels: 2,
  hasPackets: true,
  canDecode: true,
};

describe("chooseAudio", () => {
  it("answers none when no track has packets", () => {
    expect(chooseAudio({ tracks: [{ ...aac, hasPackets: false }], canEncodeAudio: true })).toEqual({
      kind: "none",
    });
    expect(chooseAudio({ tracks: [], canEncodeAudio: true })).toEqual({ kind: "none" });
  });

  it("copies stereo AAC LC", () => {
    expect(chooseAudio({ tracks: [aac], canEncodeAudio: false })).toEqual({
      kind: "copy",
      track: aac,
    });
  });

  it("encodes a decodable track that cannot be copied", () => {
    expect(chooseAudio({ tracks: [opus], canEncodeAudio: true })).toEqual({
      kind: "encode",
      track: opus,
    });
  });

  it("loses the audio when it cannot be copied or encoded", () => {
    expect(chooseAudio({ tracks: [opus], canEncodeAudio: false })).toEqual({ kind: "lost" });
  });

  it("does not copy 5.1 AAC", () => {
    const surround: AudioTrackFacts = { ...aac, channels: 6 };
    expect(chooseAudio({ tracks: [surround], canEncodeAudio: true })).toEqual({
      kind: "encode",
      track: surround,
    });
    expect(chooseAudio({ tracks: [surround], canEncodeAudio: false })).toEqual({ kind: "lost" });
  });

  it("does not copy HE-AAC mp4a.40.5", () => {
    const heAac: AudioTrackFacts = { ...aac, codec: "mp4a.40.5" };
    expect(chooseAudio({ tracks: [heAac], canEncodeAudio: true })).toEqual({
      kind: "encode",
      track: heAac,
    });
  });

  it("copies the AAC track after an unknown-codec track", () => {
    const unknown: AudioTrackFacts = { trackId: 1, channels: 2, hasPackets: true, canDecode: true };
    const second: AudioTrackFacts = { ...aac, trackId: 2 };
    expect(chooseAudio({ tracks: [unknown, second], canEncodeAudio: true })).toEqual({
      kind: "copy",
      track: second,
    });
  });
});
