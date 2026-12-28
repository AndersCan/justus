import { DISPLAY_EDGE, RENDITION_EXT, THUMB_EDGE, fitWithin, readTakenAt } from "@justus/core";

import { copy } from "../copy/copy";
import { THUMB_QUALITY } from "./thumb-quality";
/**
 * Makes the copies an album shares from a photo picked in the browser (drag
 * and drop, paste, the desktop app). The native hosts do the same natively.
 * The original leaves this device only for an Originals album.
 */

const DISPLAY_QUALITY = 0.85;

/** The browser could not open the photo. It can be short of memory, so the same photo may go in later. */
export const COULD_NOT_DECODE = "justus.photos/could-not-decode";

/** `IMG_1234.HEIC` → `IMG_1234.jpg`. */
export function renamed(name: string, ext: string): string {
  const dot = name.lastIndexOf(".");
  return `${(dot > 0 ? name.slice(0, dot) : name) || "photo"}${ext}`;
}

/** A decoded photo, upright, and how to release it. */
type Decoded = { image: CanvasImageSource; width: number; height: number; close(): void };

async function decode(file: File): Promise<Decoded> {
  try {
    // Applies the EXIF orientation, so the copies are upright without it.
    const bitmap = await createImageBitmap(file);
    return {
      image: bitmap,
      width: bitmap.width,
      height: bitmap.height,
      close: () => bitmap.close(),
    };
  } catch {
    // Some files an <img> shows, createImageBitmap refuses (Chromium and
    // arithmetic-coded JPEG). An <img> drawn to a canvas is upright too.
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.src = url;
    try {
      await img.decode();
    } catch {
      URL.revokeObjectURL(url);
      const why = copy("encode_photo.this_photo_s_format_can");
      throw Object.assign(new Error(why), { code: COULD_NOT_DECODE });
    }
    return {
      image: img,
      width: img.naturalWidth,
      height: img.naturalHeight,
      close: () => URL.revokeObjectURL(url),
    };
  }
}

async function scaled(photo: Decoded, edge: number, quality: number): Promise<Blob> {
  const { width, height } = fitWithin(photo.width, photo.height, edge);
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error(copy("encode_photo.this_device_can_t_resize"));
  // JPEG has no transparency: put see-through pixels on white, not black.
  ctx.fillStyle = "#fff";
  ctx.fillRect(0, 0, width, height);
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(photo.image, 0, 0, width, height);
  const blob = await new Promise<Blob | null>((resolve) =>
    canvas.toBlob(resolve, "image/jpeg", quality),
  );
  if (!blob) throw new Error(copy("encode_photo.this_device_can_t_save"));
  return blob;
}

async function sha256Hex(bytes: ArrayBuffer): Promise<string | undefined> {
  // `crypto.subtle` needs a secure context; loopback and localhost are.
  if (!globalThis.crypto?.subtle) return undefined;
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));
  return Array.from(digest, (b) => b.toString(16).padStart(2, "0")).join("");
}

export type EncodedPhoto = {
  /** The original's name with the display copy's extension. */
  filename: string;
  display: Blob;
  thumb: Blob;
  /** Of the original, so re-adding the same file dedupes. */
  sha256?: string;
  takenAt?: string;
};

/** Far enough into a file to reach its Exif. */
const EXIF_BYTES = 1024 * 1024;

/** What goes with an original: its grid picture, unset when this browser cannot draw the photo, and when it was taken. */
export async function encodeOriginal(file: File): Promise<{ thumb?: Blob; takenAt?: string }> {
  const head = new Uint8Array(await file.slice(0, EXIF_BYTES).arrayBuffer());
  const takenAt = readTakenAt(head);
  const photo = await decode(file).catch(() => undefined);
  if (!photo) return { takenAt };
  try {
    return { takenAt, thumb: await scaled(photo, THUMB_EDGE, THUMB_QUALITY) };
  } finally {
    photo.close();
  }
}

export async function encodePhoto(file: File): Promise<EncodedPhoto> {
  const photo = await decode(file);
  try {
    const display = await scaled(photo, DISPLAY_EDGE, DISPLAY_QUALITY);
    const thumb = await scaled(photo, THUMB_EDGE, THUMB_QUALITY);
    const original = await file.arrayBuffer();
    const sha256 = await sha256Hex(original);
    const takenAt = readTakenAt(new Uint8Array(original));
    return {
      filename: renamed(file.name, RENDITION_EXT),
      display,
      thumb,
      ...(sha256 ? { sha256 } : {}),
      ...(takenAt ? { takenAt } : {}),
    };
  } finally {
    photo.close();
  }
}
