import { VideoSample } from "mediabunny";
import { EncoderError } from "../encoder-error";
import type { ShrinkDevice } from "../shrink/shrink-job";
import { VIDEO_COLOR, i420Bytes, rgbaToI420 } from "./video-yuv";

export interface PictureSize {
  /** Even. */
  width: number;
  /** Even. */
  height: number;
}

export interface PaintedFrame {
  sample: VideoSample;
  /** Of the painted frame, in seconds. */
  timestamp: number;
}

export type PaintFrame = (frame: PaintedFrame) => VideoSample;

/**
 * Draws each frame upright at the asked size, on one canvas that is used again. The canvas is
 * sRGB, so every output is SDR.
 */
export function createFramePainter(device: ShrinkDevice, size: PictureSize): PaintFrame {
  const { width, height } = size;
  if (width % 2 !== 0 || height % 2 !== 0) {
    throw new EncoderError("cannot-encode", `odd size ${width}x${height}`);
  }
  const canvas = device.createCanvas(width, height);
  const context = canvas.getContext("2d", { alpha: false });
  if (!context) {
    throw new EncoderError("cannot-encode", "no 2d canvas");
  }
  context.imageSmoothingQuality = "high";
  const pixels = new Uint8Array(i420Bytes(width, height));
  return ({ sample, timestamp }) => {
    sample.draw(context, 0, 0, width, height);
    rgbaToI420(context.getImageData(0, 0, width, height), pixels);
    // The frame copies the bytes, so the next one may write over them.
    const frame = new VideoFrame(pixels, {
      format: "I420",
      codedWidth: width,
      codedHeight: height,
      colorSpace: VIDEO_COLOR,
      timestamp: 0,
    });
    return new VideoSample(frame, { timestamp, duration: sample.duration });
  };
}
