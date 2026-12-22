import { EncoderError } from "../encoder-error";

interface AvcLevel {
  /** As written in the codec string. */
  code: number;
  frameBlocks: number;
  blocksPerSecond: number;
  /** Bits a second, for the High profile. */
  bitrate: number;
}

/** H.264 table A-1, up to 4.1: the highest level every viewer plays. */
const AVC_LEVELS: readonly AvcLevel[] = [
  { code: 0x1e, frameBlocks: 1620, blocksPerSecond: 40_500, bitrate: 12_500_000 },
  { code: 0x1f, frameBlocks: 3600, blocksPerSecond: 108_000, bitrate: 17_500_000 },
  { code: 0x20, frameBlocks: 5120, blocksPerSecond: 216_000, bitrate: 25_000_000 },
  { code: 0x28, frameBlocks: 8192, blocksPerSecond: 245_760, bitrate: 25_000_000 },
  { code: 0x29, frameBlocks: 8192, blocksPerSecond: 245_760, bitrate: 62_500_000 },
];
const BLOCK_EDGE = 16;
const HIGH_PROFILE = "avc1.6400";

export interface AvcPicture {
  width: number;
  height: number;
  framesPerSecond: number;
  bitrate: number;
}

/** The High profile codec string with the lowest level that fits. */
export function avcCodecString(picture: AvcPicture): string {
  const frameBlocks =
    Math.ceil(picture.width / BLOCK_EDGE) * Math.ceil(picture.height / BLOCK_EDGE);
  const blocksPerSecond = frameBlocks * picture.framesPerSecond;
  const level = AVC_LEVELS.find(
    (candidate) =>
      frameBlocks <= candidate.frameBlocks &&
      blocksPerSecond <= candidate.blocksPerSecond &&
      picture.bitrate <= candidate.bitrate,
  );
  if (!level) {
    throw new EncoderError("cannot-encode", "the picture needs a level above 4.1");
  }
  return HIGH_PROFILE + level.code.toString(16);
}
