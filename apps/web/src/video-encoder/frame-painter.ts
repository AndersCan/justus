import { VideoSample } from "mediabunny";
import { EncoderError } from "./encoder-error";
import type { ShrinkDevice } from "./shrink-job";

export interface PictureSize {
  width: number;
  height: number;
}

export interface PaintedFrame {
  sample: VideoSample;
  timestamp: number;
}

export type PaintFrame = (frame: PaintedFrame) => VideoSample;

/**
 * Draws each frame upright at the asked size, on one canvas that is used again. The canvas is
 * sRGB, so every output is SDR.
 */
export function createFramePainter(device: ShrinkDevice, size: PictureSize): PaintFrame {
  const canvas = device.createCanvas(size.width, size.height);
  const context = canvas.getContext("2d", { alpha: false });
  if (!context) {
    throw new EncoderError("cannot-encode", "no 2d canvas");
  }
  context.imageSmoothingQuality = "high";
  return ({ sample, timestamp }) => {
    sample.draw(context, 0, 0, size.width, size.height);
    return new VideoSample(canvas, { timestamp, duration: sample.duration });
  };
}
