import { inspectPhoto, type OriginalFacts } from "@justus/core";
import type { Files } from "../ports/files.ts";
import type { ConvertAnswer, ConvertJob, HostConvert } from "./convert-port.ts";
import type { CrashNote } from "./format-crash-note.ts";
import type { OriginalRef } from "./open-original.ts";
import { readerOfFile } from "./read-bytes.ts";

/** `cannot`: this phone never will. `later`: it may at another time. */
export type NotMade = "cannot" | "later";

/** The largest photo a phone converts: decoding takes its memory for every pixel. */
export const MAX_CONVERT_PIXELS = 52_000_000;
/** A HEIC is coded in whole tiles, so a wide photo within the limit has some pixels more behind its edges. */
export const MAX_CODED_PIXELS = 56_000_000;

const LOCAL_READ_MS = 5_000;
/** What this file leaves in the work folder when the app ends. */
const WORK_NAME = /^convert-\d+\.(photo|jpg)$/;

export interface ConvertPhotoDeps {
  fs: Files;
  /** In the app's cache. */
  workFolder: string;
  note: CrashNote;
  convert: HostConvert;
  /** Whether this many bytes fit and leave the phone the free space it needs. */
  hasRoom(bytes: number): boolean;
}

interface WorkFile {
  path: string;
}

/** One name for an original on this phone, also after a restart. */
export function photoKeyOf(photo: OriginalRef): string {
  return `${photo.folderId}/${photo.drive.key}/${photo.id}`;
}

export type ConvertPhoto = (photo: OriginalRef) => Promise<WorkFile | NotMade>;

/** Makes a JPEG file of an original whose bytes are on this phone. Rejects when the disk or drive fails. */
export function createConvertPhoto(deps: ConvertPhotoDeps): ConvertPhoto {
  const { fs, workFolder, note, convert } = deps;
  let lastNumber = 0;
  deleteLeftovers(deps);

  /** Copies the original to a file. Its record is what somebody else says, so the copy is looked at again. */
  async function copyOriginal(photo: OriginalRef, options: WorkFile): Promise<"copied" | NotMade> {
    const { bytes: size } = photo.facts;
    const range = { start: 0, end: size - 1, timeoutMs: LOCAL_READ_MS };
    const found = await photo.drive.readRange(photo.path, range);
    if (found.kind !== "open") return "later";
    const handle = fs.openSync(options.path, "w");
    try {
      if (found.size !== size) return "cannot";
      for await (const piece of found.stream) fs.writeSync(handle, piece);
    } finally {
      fs.closeSync(handle);
      found.stream.destroy();
    }
    return fs.statSync(options.path).size === size ? "copied" : "later";
  }

  async function checkCopy(photo: OriginalRef, copy: WorkFile): Promise<"good" | NotMade> {
    const copied = await copyOriginal(photo, copy);
    if (copied !== "copied") return copied;
    const inspected = await inspectPhoto(readerOfFile(fs, copy), { size: photo.facts.bytes });
    if (!inspected.ok) return inspected.why === "unreadable" ? "later" : "cannot";
    return mayConvert(inspected.facts, inspected) ? "good" : "cannot";
  }

  async function convertNoted(photo: OriginalRef, job: ConvertJob): Promise<ConvertAnswer> {
    note.begin(photoKeyOf(photo));
    let answer: ConvertAnswer = "later";
    try {
      answer = await convert(job);
      return answer;
    } finally {
      note.end({ isMade: answer === "made" });
    }
  }

  return async (photo) => {
    // The copy the phone reads, and the JPEG.
    if (!deps.hasRoom(2 * photo.facts.bytes)) return "later";
    lastNumber += 1;
    const path = `${workFolder}/convert-${lastNumber}.photo`;
    const out = `${workFolder}/convert-${lastNumber}.jpg`;
    fs.mkdirSync(workFolder, { recursive: true });
    let isMade = false;
    try {
      const checked = await checkCopy(photo, { path });
      if (checked !== "good") return checked;
      const answer = await convertNoted(photo, { path, out });
      if (answer !== "made") return answer;
      isMade = fs.existsSync(out);
      return isMade ? { path: out } : "cannot";
    } finally {
      fs.rmSync(path, { force: true });
      if (!isMade) fs.rmSync(out, { force: true });
    }
  };
}

interface MayConvertOptions {
  /** As `inspectPhoto` found it. Not known yet for a photo that only its record describes. */
  codedPixels?: number;
}

/** A crop or a grid can hide most of what a decoder works through, so that counts as well. */
export function mayConvert(facts: OriginalFacts, options: MayConvertOptions = {}): boolean {
  const { format, width = Infinity, height = Infinity } = facts;
  const { codedPixels = 0 } = options;
  if (format === "other" || codedPixels > MAX_CODED_PIXELS) return false;
  return width * height <= MAX_CONVERT_PIXELS;
}

function deleteLeftovers(deps: Pick<ConvertPhotoDeps, "fs" | "workFolder">): void {
  const { fs, workFolder } = deps;
  if (!fs.existsSync(workFolder)) return;
  for (const name of fs.readdirSync(workFolder)) {
    if (WORK_NAME.test(String(name))) fs.rmSync(`${workFolder}/${String(name)}`, { force: true });
  }
}
