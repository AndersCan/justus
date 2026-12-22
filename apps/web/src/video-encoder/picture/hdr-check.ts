import type { ShrinkDevice } from "../shrink/shrink-job";

const EDGE = 64;
const TEN_BIT_BLACK = 64;
const TEN_BIT_RANGE = 876;
const NEUTRAL_CHROMA = 512;
/** Signal level of a sheet of white paper: 203 nits, from ITU-R BT.2408. */
const REFERENCE_WHITE: Readonly<Record<string, number>> = { hlg: 0.75, pq: 0.58 };
const GREY = 0.35;
/** Untouched PQ white is 148. */
const MIN_WHITE = 165;
/**
 * A converted grey is about 0.35 of white on both curves. Untouched HLG gives 0.47 and PQ 0.6,
 * which people see as a washed-out picture.
 */
const MAX_GREY_TO_WHITE = 0.42;

/** Paints a known HDR grey and white and looks: some browsers copy the numbers and call it done. */
export function canConvertHdr(colorSpace: VideoColorSpaceInit, device: ShrinkDevice): boolean {
  const white = REFERENCE_WHITE[colorSpace.transfer ?? ""];
  if (white === undefined) {
    return false;
  }
  try {
    const paintedWhite = paintLevel(white, { colorSpace, device });
    const paintedGrey = paintLevel(GREY, { colorSpace, device });
    return paintedWhite >= MIN_WHITE && paintedGrey / paintedWhite <= MAX_GREY_TO_WHITE;
  } catch {
    return false;
  }
}

interface HdrPaint {
  colorSpace: VideoColorSpaceInit;
  device: ShrinkDevice;
}

/** The brightness, from 0 to 255, that a flat HDR frame gets on an ordinary canvas. */
function paintLevel(level: number, { colorSpace, device }: HdrPaint): number {
  const pixels = EDGE * EDGE;
  const planes = new Uint16Array(pixels + pixels / 2).fill(NEUTRAL_CHROMA);
  planes.fill(Math.round(TEN_BIT_BLACK + level * TEN_BIT_RANGE), 0, pixels);
  // The type list of the platform lacks the 10-bit formats that browsers have.
  const format = "I420P10" as VideoPixelFormat;
  const frame = new VideoFrame(planes, {
    format,
    codedWidth: EDGE,
    codedHeight: EDGE,
    timestamp: 0,
    colorSpace,
  });
  try {
    const context = device.createCanvas(EDGE, EDGE).getContext("2d", { alpha: false });
    context?.drawImage(frame, 0, 0);
    return context?.getImageData(EDGE / 2, EDGE / 2, 1, 1).data[1] ?? 0;
  } finally {
    frame.close();
  }
}
