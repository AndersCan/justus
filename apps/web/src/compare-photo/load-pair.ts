import { hasHdrGainMap, isVideoEncoderFailure, type PickedMedia } from "@justus/core";
import { gateway } from "../gateway";
import { encodePhoto } from "../utils/encode-photo";

/**
 * One photo twice, for the page that compares them: the original as it was picked, and the smaller
 * copy an album would get, made by the same code that makes it for an album. Nothing is added.
 */

export interface ComparedFile {
  /** A data URL: the page's Content-Security-Policy draws no object URLs, and a canvas would lose HDR and wide colour. */
  url: string;
  bytes: number;
  /** The file says how much brighter than white its highlights are. */
  hasHdr: boolean;
  kind: FileKind;
  /** In pixels. Unset when this web view cannot show the file. */
  size?: { width: number; height: number };
}

export interface ComparedPhoto {
  original: ComparedFile;
  small: ComparedFile;
}

export type LoadOutcome =
  | { kind: "loaded"; photo: ComparedPhoto }
  | { kind: "nothingPicked" }
  | { kind: "failed" };

export type FileKind = "JPEG" | "HEIC" | "PNG" | "WebP" | "AVIF" | "other";

const MIME_TYPES: Record<FileKind, string> = {
  JPEG: "image/jpeg",
  HEIC: "image/heic",
  PNG: "image/png",
  WebP: "image/webp",
  AVIF: "image/avif",
  other: "application/octet-stream",
};

const HEIC_BRANDS = new Set(["heic", "heix", "hevc", "heim", "heis", "mif1", "msf1"]);

export interface LoadPort {
  pickMedia: typeof gateway.media.pickMedia;
  readStaged: typeof gateway.readStaged;
  discardStaged: typeof gateway.discardStaged;
  /** The bytes behind a loopback URL; undefined when they do not come. */
  download(url: string): Promise<Uint8Array<ArrayBuffer> | undefined>;
  encode(file: File): Promise<{ display: Blob }>;
  toUrl(blob: Blob): Promise<string>;
  /** Rejects when this web view cannot show the picture. */
  measure(url: string): Promise<{ width: number; height: number }>;
}

function dataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.addEventListener("load", () => resolve(String(reader.result)));
    reader.addEventListener("error", () => reject(new Error("The photo could not be read")));
    reader.readAsDataURL(blob);
  });
}

const appPort: LoadPort = {
  pickMedia: (args) => gateway.media.pickMedia(args),
  readStaged: (path) => gateway.readStaged(path),
  discardStaged: (paths) => gateway.discardStaged(paths),
  async download(url) {
    const response = await fetch(url).catch(() => undefined);
    if (!response?.ok) return undefined;
    return new Uint8Array(await response.arrayBuffer());
  },
  encode: encodePhoto,
  toUrl: dataUrl,
  async measure(url) {
    const image = new Image();
    image.src = url;
    await image.decode();
    return { width: image.naturalWidth, height: image.naturalHeight };
  },
};

interface Span {
  from: number;
  to: number;
}

function textAt(bytes: Uint8Array, span: Span): string {
  return String.fromCharCode(...bytes.subarray(span.from, span.to));
}

/** What the file is by its first bytes: its name and the picker's type can both be wrong. */
export function fileKind(bytes: Uint8Array): FileKind {
  if (bytes[0] === 0xff && bytes[1] === 0xd8) return "JPEG";
  if (textAt(bytes, { from: 1, to: 4 }) === "PNG") return "PNG";
  if (textAt(bytes, { from: 8, to: 12 }) === "WEBP") return "WebP";
  if (textAt(bytes, { from: 4, to: 8 }) !== "ftyp") return "other";
  const brand = textAt(bytes, { from: 8, to: 12 });
  if (brand === "avif") return "AVIF";
  return HEIC_BRANDS.has(brand) ? "HEIC" : "other";
}

async function describe(
  bytes: Uint8Array<ArrayBuffer>,
  port: Pick<LoadPort, "toUrl" | "measure">,
): Promise<ComparedFile> {
  const kind = fileKind(bytes);
  const url = await port.toUrl(new Blob([bytes], { type: MIME_TYPES[kind] }));
  const size = await port.measure(url).catch(() => undefined);
  return { url, bytes: bytes.length, hasHdr: hasHdrGainMap(bytes), kind, size };
}

interface PairBytes {
  original: Uint8Array<ArrayBuffer>;
  small: Uint8Array<ArrayBuffer>;
}

async function toPair(pair: PairBytes, port: LoadPort): Promise<LoadOutcome> {
  const photo = {
    original: await describe(pair.original, port),
    small: await describe(pair.small, port),
  };
  return { kind: "loaded", photo };
}

async function readPicked(
  path: string,
  port: LoadPort,
): Promise<Uint8Array<ArrayBuffer> | undefined> {
  const [, staged] = await port.readStaged(path);
  return staged ? port.download(staged.picture) : undefined;
}

async function readPair(picked: PickedMedia, port: LoadPort): Promise<LoadOutcome> {
  if (picked.original === undefined) return { kind: "failed" };
  // One after the other: the backend serves one picked file at a time.
  const original = await readPicked(picked.original, port);
  const small = await readPicked(picked.path, port);
  return original && small ? toPair({ original, small }, port) : { kind: "failed" };
}

function readFailed(error: unknown): LoadOutcome {
  console.error("compare photo: could not read the photo", error);
  return { kind: "failed" };
}

/** One photo from the phone's own picker. The files it staged are deleted: an original can hold the place it was taken. */
export async function loadFromPhone(port: LoadPort = appPort): Promise<LoadOutcome> {
  const [, result] = await port.pickMedia({ limit: 1, photosOnly: true });
  if (!result || isVideoEncoderFailure(result)) return { kind: "failed" };
  const [picked] = result.items;
  if (!picked) return { kind: result.skipped ? "failed" : "nothingPicked" };
  if (picked.kind !== "photo") return { kind: "failed" };
  // Whatever goes wrong, the files are deleted and the page can pick again.
  const outcome = await readPair(picked, port).catch(readFailed);
  const staged = [picked.path, picked.thumb, picked.original].filter((file) => file !== undefined);
  const [error] = await port.discardStaged(staged);
  if (error) console.error("compare photo: could not delete the picked files", error);
  return outcome;
}

async function bytesOf(blob: Blob): Promise<Uint8Array<ArrayBuffer>> {
  return new Uint8Array(await blob.arrayBuffer());
}

/** A photo chosen in a browser or the desktop app. */
export async function loadFromFile(file: File, port: LoadPort = appPort): Promise<LoadOutcome> {
  const encoded = await port.encode(file).catch(() => undefined);
  if (!encoded) return { kind: "failed" };
  const pair = { original: await bytesOf(file), small: await bytesOf(encoded.display) };
  return toPair(pair, port).catch(readFailed);
}
