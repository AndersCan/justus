import type { Photo } from "@justus/core";
import type { AlbumCover } from "../../cover-photo/cover-photo";
import { photoKey } from "../../machines/gallery-machine";

/** Reads the average color of a picture as "#rrggbb"; undefined when it cannot. Ends its request when aborted. */
export type ReadColor = (pictureUrl: string, signal: AbortSignal) => Promise<string | undefined>;

export interface LearnColorsOptions {
  /** Aborted when the colors are no longer shown. */
  signal: AbortSignal;
  /** Called with the photo keys learned since the last call. */
  onLearned: (keys: readonly string[]) => void;
  /** Reads a picture's color; defaults to readPictureColor. */
  readColor?: ReadColor;
}

/** Pictures read at once. */
export const READ_AT_ONCE = 4;
/** Colors reported per batch. */
export const LEARNED_AT_ONCE = 24;

/** A picture that takes longer, in ms, keeps the gray of a day without a color. */
export const READ_WAIT_MS = 5000;

const SAMPLE_SIZE = 8;

/** By `photoKey`. Only in memory: on the phone's disk they would outlive a deleted photo or a left album. */
const colors = new Map<string, string>();

function whenAborted(signal: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    if (signal.aborted) resolve();
    else signal.addEventListener("abort", () => resolve(), { once: true });
  });
}

/** The color of a photo by its `photoKey`, or undefined. */
export function knownColor(key: string): string | undefined {
  return colors.get(key);
}

/** Forgets every color. For tests. */
export function forgetColors(): void {
  colors.clear();
}

/** True when this phone has the picture, so reading it asks no other phone for it. */
export function isPictureHere(photo: Pick<Photo, "mine" | "holders">): boolean {
  const { mine, holders } = photo;
  if (mine) return true;
  return holders?.kind === "inAlbum" && (holders.here || holders.previewHere);
}

/** Reads the unknown colors of the covers, reports them in batches, and resolves when done or aborted. */
export async function learnColors(
  covers: readonly AlbumCover[],
  options: LearnColorsOptions,
): Promise<void> {
  const readColor = options.readColor ?? readPictureColor;
  const { signal, onLearned } = options;
  const queued = new Set<string>();
  const toRead: AlbumCover[] = [];
  for (const cover of covers) {
    const key = photoKey(cover.photo);
    if (knownColor(key) !== undefined || queued.has(key)) continue;
    queued.add(key);
    toRead.push(cover);
  }

  const pending: string[] = [];
  function flush(): void {
    if (pending.length === 0) return;
    const keys = pending.splice(0);
    if (!signal.aborted) onLearned(keys);
  }

  function readSafely(pictureUrl: string): Promise<string | undefined> {
    return Promise.resolve()
      .then(() => readColor(pictureUrl, signal))
      .catch(() => undefined);
  }

  let nextIndex = 0;
  async function worker(): Promise<void> {
    while (nextIndex < toRead.length && !signal.aborted) {
      const cover = toRead[nextIndex];
      nextIndex += 1;
      if (cover === undefined) return;
      const key = photoKey(cover.photo);
      const color = await readSafely(cover.pictureUrl);
      if (signal.aborted || color === undefined) continue;
      colors.set(key, color);
      pending.push(key);
      if (pending.length >= LEARNED_AT_ONCE) flush();
    }
  }

  const workers: Promise<void>[] = [];
  for (let index = 0; index < READ_AT_ONCE; index += 1) workers.push(worker());
  await Promise.race([Promise.all(workers), whenAborted(signal)]);
  flush();
}

async function decodePicture(pictureUrl: string, signal: AbortSignal): Promise<HTMLImageElement> {
  const image = new Image();
  // An open request would hold back the other pictures of the app.
  signal.addEventListener("abort", () => image.removeAttribute("src"), { once: true });
  image.crossOrigin = "anonymous";
  image.decoding = "async";
  image.src = pictureUrl;
  await image.decode();
  return image;
}

function hexByte(value: number): string {
  return Math.round(value).toString(16).padStart(2, "0");
}

function averageColor(image: HTMLImageElement): string | undefined {
  const canvas = document.createElement("canvas");
  canvas.width = SAMPLE_SIZE;
  canvas.height = SAMPLE_SIZE;
  const context = canvas.getContext("2d");
  if (context === null) return undefined;
  context.imageSmoothingQuality = "high";
  context.drawImage(image, 0, 0, SAMPLE_SIZE, SAMPLE_SIZE);
  const pixels = context.getImageData(0, 0, SAMPLE_SIZE, SAMPLE_SIZE).data;
  let redSum = 0;
  let greenSum = 0;
  let blueSum = 0;
  for (let index = 0; index < pixels.length; index += 4) {
    redSum += pixels[index] ?? 0;
    greenSum += pixels[index + 1] ?? 0;
    blueSum += pixels[index + 2] ?? 0;
  }
  const count = pixels.length / 4;
  const redHex = hexByte(redSum / count);
  const greenHex = hexByte(greenSum / count);
  const blueHex = hexByte(blueSum / count);
  return `#${redHex}${greenHex}${blueHex}`;
}

/** The average color of a picture over an 8 by 8 canvas, as "#rrggbb"; undefined when it cannot be read. */
export function readPictureColor(
  pictureUrl: string,
  signal: AbortSignal,
): Promise<string | undefined> {
  const reading = new AbortController();
  function stop(): void {
    reading.abort();
  }
  const timer = setTimeout(stop, READ_WAIT_MS);
  signal.addEventListener("abort", stop, { once: true });
  return decodePicture(pictureUrl, reading.signal)
    .then(averageColor)
    .catch(() => undefined)
    .finally(() => {
      clearTimeout(timer);
      signal.removeEventListener("abort", stop);
    });
}
