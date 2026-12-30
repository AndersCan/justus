import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { CHANGELOG, changelogSection, PLAY_LIMIT, releaseNote, userLines } from "./release-note.ts";

export const CATALOGUE = "apps/web/src/copy/en.json";
export const SHOTS_MANIFEST = "apps/android/fastlane/store-screenshots.json";
/** Folder supply uploads every image from; its *Screenshots folders hold the screenshots. */
export const IMAGES_DIR = "apps/android/fastlane/metadata/android/en-US/images";

interface Catalogue {
  [id: string]: { status: string };
}

interface Manifest {
  [name: string]: { approved?: boolean };
}

/** Ids of catalogue entries whose status is not "approved", filtered by id prefix. */
interface DraftIdsOptions {
  /** keep only ids starting with this prefix */
  prefix?: string;
}

export function draftIds(catalogue: Catalogue, options: DraftIdsOptions = {}): string[] {
  const prefix = options.prefix ?? "";
  return Object.entries(catalogue)
    .filter(([id, entry]) => id.startsWith(prefix) && entry.status !== "approved")
    .map(([id]) => id)
    .sort();
}

/** The screenshots the listing uploads; must match SCREENSHOTS in apps/android/fastlane/Fastfile. */
export const STORE_SHOTS = [
  "01_share",
  "02_direct",
  "03_you_decide",
  "04_album",
  "05_invite",
  "06_keep",
  "07_app_lock",
  "08_originals",
];

/** Expected store screenshots whose manifest entry is missing or not approved: true. */
export function draftShots(manifest: Manifest): string[] {
  return STORE_SHOTS.filter((name) => manifest[name]?.approved !== true).sort();
}

/**
 * Screenshot files supply uploads that the manifest does not approve. Phone images are approved by
 * their STORE_SHOTS name (draftShots); every other file is approved by its own path entry,
 * e.g. "sevenInchScreenshots/01_album.png": { "approved": true }.
 */
export function unmanifestedShots(files: string[], manifest: Manifest = {}): string[] {
  const other: string[] = [];
  for (const file of files) {
    const isPhoneShot =
      file.startsWith("phoneScreenshots/") && STORE_SHOTS.includes(path.basename(file, ".png"));
    if (!isPhoneShot && manifest[file]?.approved !== true) other.push(file);
  }
  other.sort((a, b) => a.localeCompare(b));
  return other;
}

/** The entries of a directory; none when it does not exist. */
export function unsafeListDir(dir: string): fs.Dirent[] {
  return fs.existsSync(dir) ? fs.readdirSync(dir, { withFileTypes: true }) : [];
}

type ListedEntry = Pick<fs.Dirent, "name" | "isDirectory">;

interface ScreenshotFilesOptions {
  /** reads one directory's entries */
  listDir: (dir: string) => ListedEntry[];
}

/** Relative paths "folder/file.png" of the PNGs in the *Screenshots folders of an images dir. */
export function screenshotFiles(
  imagesDir: string,
  options: ScreenshotFilesOptions = { listDir: unsafeListDir },
): string[] {
  const files: string[] = [];
  for (const folder of options.listDir(imagesDir)) {
    if (!folder.isDirectory() || !folder.name.endsWith("Screenshots")) continue;
    for (const file of options.listDir(path.join(imagesDir, folder.name))) {
      if (file.name.endsWith(".png")) files.push(`${folder.name}/${file.name}`);
    }
  }
  return files;
}

interface NoteInput {
  noteLines: string[];
  problem: string | undefined;
}

interface NoteInputOptions {
  version: string;
}

/** The [user] lines of a version's changelog section, or a problem when the version has no section. */
export function noteInput(changelog: string, options: NoteInputOptions): NoteInput {
  const version = options.version;
  const section = changelogSection(changelog, { version });
  if (section === undefined) {
    const heading = version.replace(/^v/, "");
    return {
      noteLines: [],
      problem: `No "## ${heading}" section in ${CHANGELOG}; run bumpy version first.`,
    };
  }
  return { noteLines: userLines(section), problem: undefined };
}

/**
 * What a release refuses. scope "app" is the text inside the app (everything but
 * `store.*`); "store" is the Play listing text and screenshots.
 */
interface ReleaseOptions {
  catalogue: Catalogue;
  manifest: Manifest;
  scope: string;
  noteLines?: string[];
  shotFiles?: string[];
}

export function releaseProblems(options: ReleaseOptions): string[] {
  const { catalogue, manifest, scope, noteLines = [], shotFiles = [] } = options;
  const problems: string[] = [];
  if (scope === "note") {
    // A line longer than Play's limit can never be shown; one that fits alone can still be
    // left out when the lines before it fill the note. Either way the note would drop it.
    const kept = new Set(releaseNote(noteLines).split("\n"));
    for (const line of noteLines) {
      if (`• ${line}`.length > PLAY_LIMIT) {
        problems.push(`Release note line over ${PLAY_LIMIT} characters: ${line.slice(0, 40)}…`);
      } else if (!kept.has(`• ${line}`)) {
        problems.push(
          `Release note line left out by the ${PLAY_LIMIT}-character Play limit: ${line.slice(0, 40)}…`,
        );
      }
    }
  }
  if (scope === "app") {
    const ids = draftIds(catalogue).filter((id) => !id.startsWith("store."));
    if (ids.length > 0) problems.push(`Draft app text: ${ids.join(", ")}`);
  }
  if (scope === "store") {
    const ids = draftIds(catalogue, { prefix: "store." });
    if (ids.length > 0) problems.push(`Draft store listing text: ${ids.join(", ")}`);
    const shots = [...draftShots(manifest), ...unmanifestedShots(shotFiles, manifest)];
    if (shots.length > 0) problems.push(`Store screenshots not approved: ${shots.join(", ")}`);
  }
  return problems;
}

function main(): void {
  const scope = process.argv[2];
  if (scope !== "app" && scope !== "store" && scope !== "note") {
    console.error("usage: check-copy-release.ts app|store|note <version>");
    process.exit(2);
  }
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
  function read(file: string) {
    return JSON.parse(fs.readFileSync(path.join(root, file), "utf8"));
  }
  const version = process.argv[3] ?? "";
  if (scope === "note" && !/^v?\d+\.\d+\.\d+/.test(version)) {
    console.error("usage: check-copy-release.ts note <version>");
    process.exit(2);
  }
  // Optional 4th argument: a changelog path, for tests.
  const changelog = process.argv[4] ?? path.join(root, CHANGELOG);
  const note =
    scope === "note"
      ? noteInput(fs.existsSync(changelog) ? fs.readFileSync(changelog, "utf8") : "", { version })
      : { noteLines: [], problem: undefined };
  const noteLines = note.noteLines;
  const problems = releaseProblems({
    catalogue: scope === "note" ? {} : read(CATALOGUE),
    manifest: scope === "note" ? {} : read(SHOTS_MANIFEST),
    scope,
    noteLines,
    shotFiles: scope === "store" ? screenshotFiles(path.join(root, IMAGES_DIR)) : [],
  });
  if (note.problem) problems.unshift(note.problem);
  if (problems.length > 0) {
    for (const line of problems) console.error(line);
    console.error(
      "Text: review it against docs/voice.md and the code, then set status to approved in en.json. Screenshots: only the owner sets approved in store-screenshots.json.",
    );
    process.exit(1);
  }
  console.log(`Copy release gate (${scope}): everything approved.`);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) main();
