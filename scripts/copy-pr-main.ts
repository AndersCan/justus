import { applyEdits, catalogueText, prBody, prTitle } from "./copy-pr-lib.ts";
import type { AppliedEdit, EditsFile, SkippedEdit } from "./copy-pr-lib.ts";
import {
  copyFileSync,
  existsSync,
  mkdtempSync,
  readFileSync,
  renameSync,
  rmSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { dirname, join, resolve } from "node:path";
import { left, readEdits, right } from "../apps/web/copy-edits-plugin.ts";
import type { Either } from "../apps/web/copy-edits-plugin.ts";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";
import type { SpawnSyncReturns } from "node:child_process";
import { tmpdir } from "node:os";

/**
 * `pnpm copy:pr [--dry-run]`: opens one PR that approves the copy edited with
 * `pnpm dev:copy` (Alt+E). Works in a temporary worktree on fresh origin/main,
 * so the checkout is untouched. Edits that were skipped stay in .copy-edits.json.
 */

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const CATALOGUE = "apps/web/src/copy/en.json";
const EDITS_FILE = ".copy-edits.json";
const NO_EDITS = "No edited text in .copy-edits.json. Start pnpm dev:copy and press Alt+E.";

/**
 * @typedef {object} SpawnOptions
 * @property {string[]} args
 * @property {string} [cwd]
 */
interface SpawnOptions {
  args: string[];
  cwd?: string;
}

/**
 * The fields of spawnSync's result that the code reads.
 */
interface SpawnResult {
  error?: Error;
  status?: SpawnSyncReturns<string>["status"];
  stdout?: string;
  stderr?: string;
}

/**
 * Runs a command and returns spawnSync's result. The only process call.
 *
 * @param command
 * @param options
 */
export function unsafeSpawn(command: string, options: SpawnOptions): SpawnResult {
  return spawnSync(command, options.args, { cwd: options.cwd, encoding: "utf8" });
}

/**
 * @typedef {object} CopyOptions
 * @property {string} destination
 */
interface CopyOptions {
  destination: string;
}

/**
 * @param source
 * @param options
 */
export function unsafeCopyFile(source: string, options: CopyOptions): void {
  copyFileSync(source, options.destination);
}

/**
 * @typedef {object} WriteOptions
 * @property {string} text
 */
interface WriteOptions {
  text: string;
}

/**
 * @param path
 * @param options
 */
export function unsafeWriteFile(path: string, options: WriteOptions): void {
  writeFileSync(path, options.text);
}

/**
 * @typedef {object} RenameOptions
 * @property {string} destination
 */
interface RenameOptions {
  destination: string;
}

/**
 * @param source
 * @param options
 */
export function unsafeRename(source: string, options: RenameOptions): void {
  renameSync(source, options.destination);
}

/**
 * @param path
 */
export function unsafeReadFile(path: string): string {
  return readFileSync(path, "utf8");
}

/**
 * @param path
 */
export function unsafeExists(path: string): boolean {
  return existsSync(path);
}

/**
 * @param path
 */
export function unsafeUnlink(path: string): void {
  unlinkSync(path);
}

/**
 * A new empty directory under the system temp directory.
 */
export function unsafeMkTemp() {
  return mkdtempSync(join(tmpdir(), "copy-pr-"));
}

/**
 * @param path
 */
export function unsafeRemove(path: string): void {
  rmSync(path, { recursive: true, force: true });
}

/**
 * The real process, file system and console. Each caller takes it as `io`, so
 * a test passes fakes; the real one is the default.
 */
export const unsafeIo = {
  spawn: unsafeSpawn,
  copyFile: unsafeCopyFile,
  writeFile: unsafeWriteFile,
  rename: unsafeRename,
  readFile: unsafeReadFile,
  exists: unsafeExists,
  unlink: unsafeUnlink,
  mkTemp: unsafeMkTemp,
  remove: unsafeRemove,
  print: (text: string) => console.log(text),
  printError: (text: string) => console.error(text),
  setExitCode: (code: number) => {
    process.exitCode = code;
  },
};

export type Io = typeof unsafeIo;

function attempt<Value>(action: () => Value): Either<string, Value> {
  try {
    return right(action());
  } catch (error) {
    return left(String(error));
  }
}

interface WriteTextOptions {
  path: string;
  text: string;
  io?: Io;
}

/**
 * Writes `text` to `path` atomically (temporary file, then rename).
 *
 * @param options
 */
export function writeText(options: WriteTextOptions) {
  const { path, text, io = unsafeIo } = options;
  const temporary = `${path}.tmp`;
  return attempt(() => {
    io.writeFile(temporary, { text });
    io.rename(temporary, { destination: path });
  });
}

interface RunOptions {
  command: string;
  args: string[];
  cwd?: string;
  io?: Io;
}

/**
 * Runs a command: right is its stdout, left the failure with its stderr.
 *
 * @param options
 */
export function run(options: RunOptions) {
  const { command, args, cwd, io = unsafeIo } = options;
  const result = io.spawn(command, { args, cwd });
  if (result.error !== undefined) return left(`${command} failed: ${result.error.message}`);
  if (result.status !== 0) {
    const joined = args.join(" ");
    return left(`${command} ${joined} failed:\n${result.stderr}`);
  }
  return right(result.stdout ?? "");
}

function ghLoggedIn(io: Io) {
  const result = io.spawn("gh", { args: ["auth", "status"] });
  return result.error === undefined && result.status === 0;
}

function pad(value: number) {
  return String(value).padStart(2, "0");
}

function stamp() {
  const date = new Date();
  const month = pad(date.getMonth() + 1);
  const year = date.getFullYear();
  const day = `${year}${month}${pad(date.getDate())}`;
  const hours = pad(date.getHours());
  const time = `${hours}${pad(date.getMinutes())}`;
  return `${day}-${time}`;
}

interface LoadEditsOptions {
  repoRoot?: string;
  io?: Io;
}

/**
 * Reads the saved edits: right(undefined) when there are none.
 *
 * @param options
 */
export function loadEdits(options: LoadEditsOptions = {}) {
  const { repoRoot = root, io = unsafeIo } = options;
  const path = join(repoRoot, EDITS_FILE);
  if (!io.exists(path)) return right(undefined);
  const read = attempt(() => io.readFile(path));
  if ("left" in read) return read;
  const parsed = readEdits(read.right);
  if ("left" in parsed) return parsed;
  return Object.keys(parsed.right.edits).length === 0 ? right(undefined) : parsed;
}

export function parseCatalogue(raw: string) {
  try {
    return right(JSON.parse(raw));
  } catch {
    return left(`${CATALOGUE} on origin/main is not valid JSON`);
  }
}

interface OpenPrOptions {
  branch: string;
  worktree: string;
  title: string;
  body: string;
  catalogue: string;
  repoRoot?: string;
  io?: Io;
}

/**
 * Commits the approval to a new branch, pushes it and opens the PR. A failed step
 * removes the worktree and the local branch; the saved edits are left alone.
 *
 * @param options
 */
export function openPr(options: OpenPrOptions) {
  const { branch, worktree, title, body, catalogue, repoRoot = root, io = unsafeIo } = options;
  const bodyFile = join(dirname(worktree), "pr-body.md");
  const steps = [
    () =>
      run({
        command: "git",
        args: ["worktree", "add", worktree, "-b", branch, "origin/main"],
        cwd: repoRoot,
        io,
      }),
    () => writeText({ path: join(worktree, CATALOGUE), text: catalogue, io }),
    () => run({ command: "git", args: ["add", CATALOGUE], cwd: worktree, io }),
    () => run({ command: "git", args: ["commit", "-m", title, "-m", body], cwd: worktree, io }),
    () => run({ command: "git", args: ["push", "-u", "origin", branch], cwd: worktree, io }),
    () => writeText({ path: bodyFile, text: body, io }),
    () =>
      run({
        command: "gh",
        args: ["pr", "create", "--base", "main", "--title", title, "--body-file", bodyFile],
        cwd: worktree,
        io,
      }),
  ];
  let url: Either<string, unknown> = right("");
  for (const step of steps) {
    url = step();
    if ("left" in url) {
      io.spawn("git", { args: ["worktree", "remove", "--force", worktree], cwd: repoRoot });
      io.spawn("git", { args: ["branch", "-D", branch], cwd: repoRoot });
      return url;
    }
  }
  // The PR is open; a leftover worktree only needs `git worktree prune` later.
  run({ command: "git", args: ["worktree", "remove", worktree], cwd: repoRoot, io });
  return right(String(url.right).trim());
}

interface KeepSkippedOptions {
  stamped: string;
  skipped: SkippedEdit[];
  edits: EditsFile;
  repoRoot?: string;
  io?: Io;
}

/**
 * Keeps a copy of the sent edits; the file then holds only the skipped ids, or is removed.
 *
 * @param options
 */
export function keepSkipped(options: KeepSkippedOptions) {
  const { stamped, skipped, edits, repoRoot = root, io = unsafeIo } = options;
  const path = join(repoRoot, EDITS_FILE);
  const destination = join(repoRoot, `.copy-edits.sent-${stamped}.json`);
  const copied = attempt(() => io.copyFile(path, { destination }));
  if ("left" in copied) return copied;
  if (skipped.length === 0) return attempt(() => io.unlink(path));
  const remaining = Object.fromEntries(skipped.map((row) => [row.id, edits.edits[row.id]]));
  const text = `${JSON.stringify({ version: edits.version, edits: remaining }, undefined, 2)}\n`;
  return writeText({ path, text, io });
}

function describeApplied(applied: AppliedEdit[]) {
  const lines = [`Approving ${applied.length} strings:`];
  for (const row of applied) lines.push(`  ${row.id}`, `    ${row.old}`, `    -> ${row.new}`);
  return lines.join("\n");
}

interface FinishOptions {
  io: Io;
  outcome: Either<string, string>;
}

/**
 * Prints the outcome; a failure sets the exit code.
 *
 * @param options
 */
function finish(options: FinishOptions) {
  const { io, outcome } = options;
  if ("left" in outcome) {
    io.printError(outcome.left);
    io.setExitCode(1);
  } else {
    io.print(outcome.right);
  }
}

interface MainOptions {
  argv?: string[];
  repoRoot?: string;
  io?: Io;
}

/**
 * Opens the approval PR, or prints what it would open with --dry-run.
 *
 * @param options
 */
export function main(options: MainOptions = {}) {
  const { argv = process.argv.slice(2), repoRoot = root, io = unsafeIo } = options;
  finish({ io, outcome: plan({ argv, repoRoot, io }) });
}

interface PlanOptions {
  argv: string[];
  repoRoot: string;
  io: Io;
}

function plan(options: PlanOptions) {
  const { argv, repoRoot, io } = options;
  const dryRun = argv.includes("--dry-run");
  const loaded = loadEdits({ repoRoot, io });
  if ("left" in loaded) return loaded;
  const edits = loaded.right;
  if (edits === undefined) return right(NO_EDITS);
  if (!dryRun && !ghLoggedIn(io)) return left("gh is not logged in. Run gh auth login.");

  const fetched = run({ command: "git", args: ["fetch", "origin", "main"], cwd: repoRoot, io });
  if ("left" in fetched) return fetched;
  const shown = run({
    command: "git",
    args: ["show", `origin/main:${CATALOGUE}`],
    cwd: repoRoot,
    io,
  });
  if ("left" in shown) return shown;
  const parsed = parseCatalogue(shown.right);
  if ("left" in parsed) return parsed;

  const result = applyEdits(parsed.right, { editsFile: edits });
  const skippedLines = result.skipped.map((row) => `${row.id}: ${row.reason}`);
  if (result.applied.length === 0) {
    const none = ["No edit applies to origin/main; nothing to approve.", ...skippedLines];
    return left(none.join("\n"));
  }
  const title = prTitle(result.applied.length);
  const body = prBody(result.applied, { skipped: result.skipped });
  const report = [describeApplied(result.applied), ...skippedLines].join("\n");
  if (dryRun) {
    return right(`${report}\n\nPR title: ${title}\n\n${body}\nDry run: nothing changed.`);
  }

  const stamped = stamp();
  const branch = `copy-edits-${stamped}`;
  const exists = io.spawn("git", {
    args: ["rev-parse", "--verify", "--quiet", `refs/heads/${branch}`],
    cwd: repoRoot,
  });
  if (exists.status === 0) {
    return left(`branch ${branch} already exists; try again in a minute`);
  }
  const parent = io.mkTemp();
  const opened = openPr({
    branch,
    worktree: join(parent, "wt"),
    title,
    body,
    catalogue: catalogueText(result.next),
    repoRoot,
    io,
  });
  io.remove(parent);
  if ("left" in opened) return opened;
  const url = opened.right;
  const kept = keepSkipped({ stamped, skipped: result.skipped, edits, repoRoot, io });
  if ("left" in kept) {
    return left(`PR opened but .copy-edits.json was not updated: ${kept.left}`);
  }
  return right(`${report}\nOpened ${url}`);
}
