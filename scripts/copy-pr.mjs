import { applyEdits, catalogueText, prBody, prTitle } from "./copy-pr-lib.mjs";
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
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";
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

function attempt(action) {
  try {
    return right(action());
  } catch (error) {
    return left(String(error));
  }
}

/** Writes `text` to `path` atomically (temporary file, then rename). */
function writeText(options) {
  const { path, text } = options;
  const temporary = `${path}.tmp`;
  return attempt(() => {
    writeFileSync(temporary, text);
    renameSync(temporary, path);
  });
}

/** Runs a command: right is its stdout, left the failure with its stderr. */
function run(options) {
  const { command, args, cwd } = options;
  const result = spawnSync(command, args, { cwd, encoding: "utf8" });
  if (result.error !== undefined) return left(`${command} failed: ${result.error.message}`);
  if (result.status !== 0) {
    const joined = args.join(" ");
    return left(`${command} ${joined} failed:\n${result.stderr}`);
  }
  return right(result.stdout);
}

function ghLoggedIn() {
  const result = spawnSync("gh", ["auth", "status"], { encoding: "utf8" });
  return result.error === undefined && result.status === 0;
}

function stamp() {
  const date = new Date();
  const pad = (value) => String(value).padStart(2, "0");
  const day = `${date.getFullYear()}${pad(date.getMonth() + 1)}${pad(date.getDate())}`;
  return `${day}-${pad(date.getHours())}${pad(date.getMinutes())}`;
}

/** Reads the saved edits: right(undefined) when there are none. */
function loadEdits() {
  const path = join(root, EDITS_FILE);
  if (!existsSync(path)) return right(undefined);
  const read = attempt(() => readFileSync(path, "utf8"));
  if ("left" in read) return read;
  const parsed = readEdits(read.right);
  if ("left" in parsed) return parsed;
  return Object.keys(parsed.right.edits).length === 0 ? right(undefined) : parsed;
}

function parseCatalogue(raw) {
  try {
    return right(JSON.parse(raw));
  } catch {
    return left(`${CATALOGUE} on origin/main is not valid JSON`);
  }
}

/**
 * Commits the approval to a new branch, pushes it and opens the PR. A failed step
 * removes the worktree and the local branch; the saved edits are left alone.
 */
function openPr(options) {
  const { branch, worktree, title, body, catalogue } = options;
  const bodyFile = join(dirname(worktree), "pr-body.md");
  const steps = [
    () =>
      run({
        command: "git",
        args: ["worktree", "add", worktree, "-b", branch, "origin/main"],
        cwd: root,
      }),
    () => writeText({ path: join(worktree, CATALOGUE), text: catalogue }),
    () => run({ command: "git", args: ["add", CATALOGUE], cwd: worktree }),
    () => run({ command: "git", args: ["commit", "-m", title, "-m", body], cwd: worktree }),
    () => run({ command: "git", args: ["push", "-u", "origin", branch], cwd: worktree }),
    () => writeText({ path: bodyFile, text: body }),
    () =>
      run({
        command: "gh",
        args: ["pr", "create", "--base", "main", "--title", title, "--body-file", bodyFile],
        cwd: worktree,
      }),
  ];
  let url = right("");
  for (const step of steps) {
    url = step();
    if ("left" in url) {
      spawnSync("git", ["worktree", "remove", "--force", worktree], { cwd: root });
      spawnSync("git", ["branch", "-D", branch], { cwd: root });
      return url;
    }
  }
  // The PR is open; a leftover worktree only needs `git worktree prune` later.
  run({ command: "git", args: ["worktree", "remove", worktree], cwd: root });
  return right(url.right.trim());
}

/** Keeps a copy of the sent edits; the file then holds only the skipped ids, or is removed. */
function keepSkipped(options) {
  const { stamped, skipped, edits } = options;
  const path = join(root, EDITS_FILE);
  const copied = attempt(() => copyFileSync(path, join(root, `.copy-edits.sent-${stamped}.json`)));
  if ("left" in copied) return copied;
  if (skipped.length === 0) return attempt(() => unlinkSync(path));
  const remaining = Object.fromEntries(skipped.map((row) => [row.id, edits.edits[row.id]]));
  const text = `${JSON.stringify({ version: edits.version, edits: remaining }, undefined, 2)}\n`;
  return writeText({ path, text });
}

function describeApplied(applied) {
  const lines = [`Approving ${applied.length} strings:`];
  for (const row of applied) lines.push(`  ${row.id}`, `    ${row.old}`, `    -> ${row.new}`);
  return lines.join("\n");
}

function finish(outcome) {
  if ("left" in outcome) {
    console.error(outcome.left);
    process.exitCode = 1;
  } else {
    console.log(outcome.right);
  }
}

function main(argv) {
  const dryRun = argv.includes("--dry-run");
  const loaded = loadEdits();
  if ("left" in loaded) return finish(loaded);
  const edits = loaded.right;
  if (edits === undefined) return finish(right(NO_EDITS));
  if (!dryRun && !ghLoggedIn()) return finish(left("gh is not logged in. Run gh auth login."));

  const fetched = run({ command: "git", args: ["fetch", "origin", "main"], cwd: root });
  if ("left" in fetched) return finish(fetched);
  const shown = run({ command: "git", args: ["show", `origin/main:${CATALOGUE}`], cwd: root });
  if ("left" in shown) return finish(shown);
  const parsed = parseCatalogue(shown.right);
  if ("left" in parsed) return finish(parsed);

  const result = applyEdits(parsed.right, { editsFile: edits });
  const skippedLines = result.skipped.map((row) => `${row.id}: ${row.reason}`);
  if (result.applied.length === 0) {
    const none = ["No edit applies to origin/main; nothing to approve.", ...skippedLines];
    return finish(left(none.join("\n")));
  }
  const title = prTitle(result.applied.length);
  const body = prBody(result.applied, { skipped: result.skipped });
  const report = [describeApplied(result.applied), ...skippedLines].join("\n");
  if (dryRun) {
    return finish(right(`${report}\n\nPR title: ${title}\n\n${body}\nDry run: nothing changed.`));
  }

  const stamped = stamp();
  const branch = `copy-edits-${stamped}`;
  const exists = spawnSync("git", ["rev-parse", "--verify", "--quiet", `refs/heads/${branch}`], {
    cwd: root,
  });
  if (exists.status === 0) {
    return finish(left(`branch ${branch} already exists; try again in a minute`));
  }
  const parent = mkdtempSync(join(tmpdir(), "copy-pr-"));
  const opened = openPr({
    branch,
    worktree: join(parent, "wt"),
    title,
    body,
    catalogue: catalogueText(result.next),
  });
  rmSync(parent, { recursive: true, force: true });
  if ("left" in opened) return finish(opened);
  const url = opened.right;
  const kept = keepSkipped({ stamped, skipped: result.skipped, edits });
  if ("left" in kept) {
    return finish(left(`PR opened but .copy-edits.json was not updated: ${kept.left}`));
  }
  return finish(right(`${report}\nOpened ${url}`));
}

main(process.argv.slice(2));
