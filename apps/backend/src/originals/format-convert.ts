import { inspectPhoto, type OriginalFacts } from "@justus/core";
import type { Drive } from "../ports/drive-store.ts";
import type { Files } from "../ports/files.ts";
import type { ConvertAnswer, ConvertJob, HostConvert } from "./convert-port.ts";
import type { MadeFile } from "./format-asker.ts";
import { isGoodJpeg, readerOfFile } from "./format-check.ts";
import type { CrashNote } from "./format-crash-note.ts";
import { photoKeyOf } from "./made-files.ts";
import { storeMadeFile } from "./made-files-store.ts";
import type { OriginalRef } from "./open-original.ts";

/** `cannot`: this phone never will. `later`: it may at another time. */
export type NotMade = "cannot" | "later";

/** The largest photo a phone converts: decoding takes its memory for every pixel. */
export const MAX_CONVERT_PIXELS = 52_000_000;
/** A HEIC is coded in whole tiles, so a wide photo within the limit has some pixels more behind its edges. */
export const MAX_CODED_PIXELS = 56_000_000;

const LOCAL_READ_MS = 5_000;
/** What this file leaves in the work folder when the app dies. */
const WORK_NAME = /^convert-\d+\.(photo|jpg)$/;

export interface ConvertPhotoDeps {
  fs: Files;
  workFolder: string;
  note: CrashNote;
  convert: HostConvert;
  /** This phone's own drive of the photo's album, or undefined when the album is gone. */
  ownDriveOf(photo: OriginalRef): Promise<Drive | undefined>;
  /** Whether this many bytes fit and leave the phone the free space it needs. */
  hasRoom(bytes: number): boolean;
}

interface WorkFile {
  path: string;
}

export type ConvertPhoto = (photo: OriginalRef) => Promise<MadeFile | NotMade>;

/** Makes a JPEG of an original whose bytes are on this phone, checks it and stores it. Rejects when the disk or drive fails. */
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

  async function inspectCopy(photo: OriginalRef, copy: WorkFile): Promise<OriginalFacts | NotMade> {
    const copied = await copyOriginal(photo, copy);
    if (copied !== "copied") return copied;
    const inspected = await inspectPhoto(readerOfFile(fs, copy), { size: photo.facts.bytes });
    if (!inspected.ok) return inspected.why === "unreadable" ? "later" : "cannot";
    return mayConvert(inspected.facts, inspected) ? inspected.facts : "cannot";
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

  /** What the converted file is, or undefined when it may not be shown as the photo. */
  async function inspectMade(
    path: string,
    original: OriginalFacts,
  ): Promise<OriginalFacts | undefined> {
    if (!fs.existsSync(path)) return undefined;
    const { size } = fs.statSync(path);
    const read = readerOfFile(fs, { path });
    if (!(await isGoodJpeg(read, { size, original }))) return undefined;
    const made = await inspectPhoto(read, { size });
    return made.ok ? made.facts : undefined;
  }

  return async (photo) => {
    if (note.hasCrashed(photoKeyOf(photo)) || !mayConvert(photo.facts)) return "cannot";
    const ownDrive = await deps.ownDriveOf(photo);
    if (ownDrive === undefined || !(await photo.drive.has(photo.path))) return "later";
    // The copy the phone reads, and the JPEG, which is stored before its own copy goes.
    if (!deps.hasRoom(2 * photo.facts.bytes)) return "later";
    lastNumber += 1;
    const path = `${workFolder}/convert-${lastNumber}.photo`;
    const out = `${workFolder}/convert-${lastNumber}.jpg`;
    fs.mkdirSync(workFolder, { recursive: true });
    try {
      const original = await inspectCopy(photo, { path });
      if (typeof original === "string") return original;
      // The phone that asked goes by the record, so what the record says counts too.
      const isHdr = [photo.facts.hdr, original.hdr].some((hdr) => hdr !== "no");
      const answer = await convertNoted(photo, { path, out, hdr: isHdr });
      if (answer !== "made") return answer;
      const facts = await inspectMade(out, { ...original, hdr: isHdr ? "yes" : "no" });
      if (facts === undefined) return "cannot";
      return await storeMadeFile(ownDrive, { fs, photo, path: out, facts });
    } finally {
      for (const left of [path, out]) fs.rmSync(left, { force: true });
    }
  };
}

interface MayConvertOptions {
  /** As `inspectPhoto` found it. Not known yet for a photo that only its record describes. */
  codedPixels?: number;
}

/** A crop or a grid can hide most of what a decoder works through, so that counts as well. */
function mayConvert(facts: OriginalFacts, options: MayConvertOptions = {}): boolean {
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
