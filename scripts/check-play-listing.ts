import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const METADATA_DIR = "apps/android/fastlane/metadata/android";
// Play Console limits, in characters.
export const LIMITS: Record<string, number> = {
  "title.txt": 30,
  "short_description.txt": 80,
  "full_description.txt": 4000,
};
export const RELEASE_NOTE_LIMIT = 500;
// Large-screen sets shown to tablet and Chromebook shoppers, under each locale's images/.
export const LARGE_SCREEN_FOLDERS = [
  "sevenInchScreenshots",
  "tenInchScreenshots",
  "chromebookScreenshots",
];
const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
const MIN_SHOTS = 4;
const MAX_SHOTS = 8;
const MIN_SIDE = 1080;
const MAX_SIDE = 7680;
const RGB_COLOUR_TYPE = 2;
const ALPHA_COLOUR_TYPES = [4, 6];

interface ListingFile {
  path: string;
  text: string;
}

interface ListingProblem {
  path: string;
  length: number;
  limit: number;
}

interface ImageFile {
  name: string;
  buffer: Buffer;
}

interface LargeScreen {
  locale: string;
  folder: string;
  dir: string;
  files: ImageFile[];
}

// The fields of fs.Dirent that the check reads.
interface DirentLike {
  name: string;
  isDirectory(): boolean;
  isFile(): boolean;
}

/** Characters as Play counts them: code points, ignoring one final line ending. */
export function playLength(text: string): number {
  return [...text.replace(/\r?\n$/, "")].length;
}

function limitFor(file: string): number | undefined {
  const name = path.basename(file);
  if (Object.hasOwn(LIMITS, name)) return LIMITS[name];
  if (path.basename(path.dirname(file)) === "changelogs" && name.endsWith(".txt")) {
    return RELEASE_NOTE_LIMIT;
  }
  return undefined;
}

/** One problem per file over its limit, in the order given. */
export function listingProblems(files: ListingFile[]): ListingProblem[] {
  const problems: ListingProblem[] = [];
  for (const file of files) {
    const limit = limitFor(file.path);
    if (limit === undefined) continue;
    const length = playLength(file.text);
    if (length > limit) problems.push({ path: file.path, length, limit });
  }
  return problems;
}

/** The message a person sees for one problem. */
export function problemLine(problem: ListingProblem): string {
  const { path: file, length, limit } = problem;
  return `${file} is ${length} characters; Play allows ${limit}`;
}

/** Reads the listing text files under metadataDir, sorted by path. */
export function readListing(metadataDir: string): ListingFile[] {
  const files: ListingFile[] = [];
  const locales = fs
    .readdirSync(metadataDir, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .sort();
  for (const locale of locales) {
    const localeDir = path.join(metadataDir, locale);
    for (const name of Object.keys(LIMITS)) {
      const file = path.join(localeDir, name);
      if (fs.existsSync(file)) files.push({ path: file, text: fs.readFileSync(file, "utf8") });
    }
    const changelogs = path.join(localeDir, "changelogs");
    if (!fs.existsSync(changelogs)) continue;
    const notes = fs
      .readdirSync(changelogs)
      .filter((name) => name.endsWith(".txt"))
      .sort();
    for (const name of notes) {
      const file = path.join(changelogs, name);
      files.push({ path: file, text: fs.readFileSync(file, "utf8") });
    }
  }
  return files;
}

interface PngHeader {
  width: number;
  height: number;
  colorType: number;
}

/** Width, height and colour type from a PNG's IHDR chunk, or undefined if it is not a PNG. */
export function pngHeader(buffer: Buffer): PngHeader | undefined {
  if (buffer.length < 26) return undefined;
  const signatureOk = PNG_SIGNATURE.every((byte, i) => buffer[i] === byte);
  if (!signatureOk) return undefined;
  if (buffer.toString("ascii", 12, 16) !== "IHDR") return undefined;
  return {
    width: buffer.readUInt32BE(16),
    height: buffer.readUInt32BE(20),
    colorType: buffer[25],
  };
}

interface ImageProblemsOptions {
  files: ImageFile[]; // the folder's files, sorted by name
}

/**
 * Problems with one large-screen folder.
 * @param {string} folder label used in messages
 * @param {ImageProblemsOptions} options
 */
export function imageProblems(folder: string, options: ImageProblemsOptions): string[] {
  const { files } = options;
  if (files.length === 0) return [`${folder}: no screenshots; Play needs at least ${MIN_SHOTS}`];
  if (files.length < MIN_SHOTS || files.length > MAX_SHOTS) {
    return [`${folder}: ${files.length} screenshots; Play needs ${MIN_SHOTS} to ${MAX_SHOTS}`];
  }
  const problems = [];
  for (const { name, buffer } of files) {
    const where = `${folder}/${name}`;
    const header = pngHeader(buffer);
    if (header === undefined) {
      problems.push(`${where} is not a PNG`);
      continue;
    }
    const { width, height, colorType } = header;
    const size = `${width}x${height}`;
    const exactRatio = width * 16 === height * 9 || width * 9 === height * 16;
    if (!exactRatio) problems.push(`${where} is ${size}; Play needs exactly 9:16 or 16:9`);
    const sideInRange = Math.min(width, height) >= MIN_SIDE && Math.max(width, height) <= MAX_SIDE;
    if (!sideInRange) {
      problems.push(`${where} is ${size}; each side must be ${MIN_SIDE}-${MAX_SIDE} px`);
    }
    if (ALPHA_COLOUR_TYPES.includes(colorType)) {
      problems.push(`${where} has alpha (colour type ${colorType}); Play needs RGB`);
    } else if (colorType !== RGB_COLOUR_TYPE) {
      problems.push(
        `${where} is colour type ${colorType}; Play needs RGB (type ${RGB_COLOUR_TYPE})`,
      );
    }
  }
  return problems;
}

/** Real filesystem read: the entries of a directory, or none if it is missing. */
export function unsafeListDir(dir: string): DirentLike[] {
  try {
    return fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return [];
  }
}

/** Real filesystem read: a file's bytes. */
export function unsafeReadFile(file: string): Buffer {
  return fs.readFileSync(file);
}

interface NamesOfOptions {
  kind: "isDirectory" | "isFile"; // the Dirent test an entry must pass
}

/**
 * Names of the entries that pass the kind test, sorted.
 * @param {object[]} entries
 * @param {NamesOfOptions} options
 */
function namesOf(entries: DirentLike[], options: NamesOfOptions): string[] {
  const names = [];
  for (const entry of entries) {
    if (entry[options.kind]()) names.push(entry.name);
  }
  return names.sort();
}

interface ReadLargeScreensOptions {
  listDir?: (dir: string) => DirentLike[]; // defaults to unsafeListDir
  readFile?: (file: string) => Buffer; // defaults to unsafeReadFile
}

/**
 * Every large-screen folder of every locale: [{locale, folder, dir, files: [{name, buffer}]}].
 * A folder that is missing has no files.
 * @param {string} metadataDir
 * @param {ReadLargeScreensOptions} [options]
 */
export function readLargeScreens(
  metadataDir: string,
  options: ReadLargeScreensOptions = {},
): LargeScreen[] {
  const listDir = options.listDir ?? unsafeListDir;
  const readFile = options.readFile ?? unsafeReadFile;
  const screens = [];
  for (const locale of namesOf(listDir(metadataDir), { kind: "isDirectory" })) {
    for (const folder of LARGE_SCREEN_FOLDERS) {
      const dir = path.join(metadataDir, locale, "images", folder);
      const files = [];
      for (const name of namesOf(listDir(dir), { kind: "isFile" })) {
        files.push({ name, buffer: readFile(path.join(dir, name)) });
      }
      screens.push({ locale, folder, dir, files });
    }
  }
  return screens;
}

interface ListingReportOptions {
  files: ListingFile[];
  screens: LargeScreen[];
  root: string; // repository root; screen folders are shown relative to it
}

/**
 * What the check says: errors (empty when the listing passes) and the summary lines.
 * @param {ListingReportOptions} options
 */
export function listingReport(options: ListingReportOptions) {
  const { files, screens, root } = options;
  const textErrors = listingProblems(files).map(problemLine);
  const imageErrors = [];
  for (const screen of screens) {
    imageErrors.push(...imageProblems(path.relative(root, screen.dir), { files: screen.files }));
  }
  const errors = [...textErrors];
  if (textErrors.length > 0) errors.push("Shorten the text, or check the limit in Play Console.");
  errors.push(...imageErrors);
  if (imageErrors.length > 0) {
    errors.push("Retake the large-screen sets with the store-captures workflow.");
  }
  const firstLocale = screens[0]?.locale;
  const counts = [];
  for (const screen of screens) {
    if (screen.locale === firstLocale) counts.push(`${screen.folder} ${screen.files.length}`);
  }
  const textLine = `Play listing text: ${files.length} file(s) within Play's limits.`;
  const countList = counts.join(", ");
  const imageLine = `Play listing images: ${countList} valid.`;
  return { errors, lines: [textLine, imageLine] };
}

interface RunCheckIo {
  out?: (line: string) => void; // stdout lines
  err?: (line: string) => void; // stderr lines
  exists?: (dir: string) => boolean; // directory test
  listing?: (dir: string) => ListingFile[]; // text files
  screens?: (dir: string) => LargeScreen[]; // image sets
}

/**
 * Runs the check at root and returns the exit code (0 when the listing passes).
 * @param {string} root repository root
 * @param {RunCheckIo} [io] I/O handlers; the real filesystem by default
 */
export function runCheck(root: string, io: RunCheckIo = {}): number {
  const out = io.out ?? console.log;
  const err = io.err ?? console.error;
  const exists = io.exists ?? fs.existsSync;
  const listing = io.listing ?? readListing;
  const screens = io.screens ?? readLargeScreens;
  const dir = path.join(root, METADATA_DIR);
  if (!exists(dir)) {
    err(`check-play-listing: no listing at ${METADATA_DIR}; update METADATA_DIR if it moved`);
    return 1;
  }
  const files = listing(dir).map((file) => ({
    ...file,
    path: path.relative(root, file.path),
  }));
  if (files.length === 0) {
    err(`check-play-listing: no listing text under ${METADATA_DIR}`);
    return 1;
  }
  const report = listingReport({ files, screens: screens(dir), root });
  if (report.errors.length > 0) {
    for (const line of report.errors) err(line);
    return 1;
  }
  for (const line of report.lines) out(line);
  return 0;
}

function main() {
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
  process.exitCode = runCheck(root);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) main();
