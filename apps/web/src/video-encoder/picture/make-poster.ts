import { THUMB_EDGE, fitWithin } from "@justus/core";
import { VideoSampleSink, type VideoSample } from "mediabunny";
import { THUMB_QUALITY } from "../../utils/thumb-quality";
import { EncoderError } from "../encoder-error";
import { openInput } from "../source/open-source";
import type { ShrinkDevice } from "../shrink/shrink-job";

/** A clip that fades in from black gets a later frame, from this long at most. */
const SEARCH_SECONDS = 1;
/** Mean brightness, from 0 to 255. Video black is 16 at most. */
const BLACK_LIMIT = 20;
const CHANNELS = 4;
const COLOURS = 3;

/** Made from the finished file, so it cannot disagree with it. */
export async function makePoster(file: Blob, device: ShrinkDevice): Promise<Blob> {
  const input = openInput(file);
  try {
    const track = await input.getPrimaryVideoTrack();
    if (!track) {
      throw new EncoderError("failed", "no picture for the poster");
    }
    const size = fitWithin(
      await track.getDisplayWidth(),
      await track.getDisplayHeight(),
      THUMB_EDGE,
    );
    const canvas = device.createCanvas(size.width, size.height);
    const context = canvas.getContext("2d", { alpha: false, willReadFrequently: true });
    if (!context) {
      throw new EncoderError("cannot-encode", "no 2d canvas");
    }
    const paint = (sample: VideoSample) => sample.draw(context, 0, 0, size.width, size.height);
    const isBlack = () =>
      meanLight(context.getImageData(0, 0, size.width, size.height)) < BLACK_LIMIT;
    const sink = new VideoSampleSink(track);
    const start = await track.getFirstTimestamp();
    if (!(await paintFirstLit(sink.samples(start, start + SEARCH_SECONDS), { paint, isBlack }))) {
      using first = await sink.getSample(start);
      if (first) {
        paint(first);
      }
    }
    return await canvas.convertToBlob({ type: "image/jpeg", quality: THUMB_QUALITY });
  } finally {
    input.dispose();
  }
}

interface PosterCanvas {
  paint(sample: VideoSample): void;
  isBlack(): boolean;
}

async function paintFirstLit(
  samples: AsyncIterable<VideoSample>,
  canvas: PosterCanvas,
): Promise<boolean> {
  for await (const sample of samples) {
    using frame = sample;
    canvas.paint(frame);
    if (!canvas.isBlack()) {
      return true;
    }
  }
  return false;
}

export function meanLight(image: Pick<ImageData, "data">): number {
  let sum = 0;
  for (const [index, value] of image.data.entries()) {
    sum += index % CHANNELS === COLOURS ? 0 : value;
  }
  return sum / ((image.data.length / CHANNELS) * COLOURS);
}
