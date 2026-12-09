import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { describe, expect, test } from "vite-plus/test";
import { fileURLToPath } from "node:url";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { tmpdir } from "node:os";
// @ts-expect-error plain script without type declarations
import { prBody } from "./copy-pr-lib.mjs";
// @ts-expect-error plain script without type declarations
import { main, unsafeIo } from "./copy-pr-main.mjs";

/** Real git in temporary repos: the approval is read from origin/main, nothing is pushed. */

interface GitOptions {
  args: string[];
  cwd: string;
}

interface RepoOptions {
  edits?: unknown;
  withScript?: boolean;
}

interface Captured {
  printed: string[];
  errors: string[];
  exit: number[];
}

const CATALOGUE = "apps/web/src/copy/en.json";
const GIT_IDENTITY = {
  GIT_AUTHOR_NAME: "t",
  GIT_AUTHOR_EMAIL: "t@example.com",
  GIT_COMMITTER_NAME: "t",
  GIT_COMMITTER_EMAIL: "t@example.com",
};

function git(options: GitOptions): string {
  const result = spawnSync("git", options.args, {
    cwd: options.cwd,
    encoding: "utf8",
    env: { ...process.env, ...GIT_IDENTITY },
  });
  if (result.status !== 0) throw new Error(result.stderr);
  return result.stdout;
}

const SCRIPTS = fileURLToPath(new URL("./", import.meta.url));
const WEB = fileURLToPath(new URL("../apps/web/", import.meta.url));

/** Copies the copy:pr entry point and its modules into a repo, at the same relative paths. */
function copyScripts(repo: string): void {
  mkdirSync(join(repo, "scripts"), { recursive: true });
  mkdirSync(join(repo, "apps/web"), { recursive: true });
  for (const name of ["copy-pr.mjs", "copy-pr-main.mjs", "copy-pr-lib.mjs"]) {
    copyFileSync(join(SCRIPTS, name), join(repo, "scripts", name));
  }
  for (const name of ["copy-edits-plugin.ts", "is-copy-edits.ts"]) {
    copyFileSync(join(WEB, name), join(repo, "apps/web", name));
  }
}

/** A repo whose origin has en.json on main, plus an optional saved edits file. */
function makeRepo(options: RepoOptions = {}): string {
  const base = mkdtempSync(join(tmpdir(), "copy-pr-e2e-"));
  const origin = join(base, "origin.git");
  const repo = join(base, "repo");
  git({ args: ["init", "--bare", "-q", "-b", "main", origin], cwd: base });
  git({ args: ["init", "-q", "-b", "main", repo], cwd: base });
  mkdirSync(join(repo, "apps/web/src/copy"), { recursive: true });
  const catalogue = { first: { text: "Old one", status: "draft", where: "w" } };
  writeFileSync(join(repo, CATALOGUE), `${JSON.stringify(catalogue, undefined, 2)}\n`);
  if (options.edits !== undefined) {
    writeFileSync(join(repo, ".copy-edits.json"), JSON.stringify(options.edits));
  }
  if (options.withScript === true) copyScripts(repo);
  git({ args: ["add", "-A"], cwd: repo });
  git({ args: ["commit", "-q", "-m", "init"], cwd: repo });
  git({ args: ["remote", "add", "origin", origin], cwd: repo });
  git({ args: ["push", "-q", "origin", "main"], cwd: repo });
  return repo;
}

function capture(): { captured: Captured; io: object } {
  const captured: Captured = { printed: [], errors: [], exit: [] };
  const io = {
    ...unsafeIo,
    print: (text: string) => captured.printed.push(text),
    printError: (text: string) => captured.errors.push(text),
    setExitCode: (code: number) => captured.exit.push(code),
  };
  return { captured, io };
}

describe("main on a real repo", () => {
  test("--dry-run prints the approval and changes nothing", () => {
    const repo = makeRepo({
      edits: { version: 1, edits: { first: { old: "Old one", new: "New one" } } },
    });
    const { captured, io } = capture();
    main({ argv: ["--dry-run"], repoRoot: repo, io });
    const body = prBody([{ id: "first", old: "Old one", new: "New one" }], { skipped: [] });
    const report = "Approving 1 strings:\n  first\n    Old one\n    -> New one";
    expect(captured).toEqual({
      printed: [
        `${report}\n\nPR title: Approve reviewed copy (1 string)\n\n${body}\nDry run: nothing changed.`,
      ],
      errors: [],
      exit: [],
    });
    expect(git({ args: ["status", "--porcelain"], cwd: repo })).toBe("");
    expect(JSON.parse(readFileSync(join(repo, ".copy-edits.json"), "utf8"))).toEqual({
      version: 1,
      edits: { first: { old: "Old one", new: "New one" } },
    });
  });

  test("the copy:pr entry point, run as package.json runs it, prints the approval", () => {
    const repo = makeRepo({
      withScript: true,
      edits: { version: 1, edits: { first: { old: "Old one", new: "New one" } } },
    });
    const result = spawnSync("node", ["scripts/copy-pr.mjs", "--dry-run"], {
      cwd: repo,
      encoding: "utf8",
      env: { ...process.env, ...GIT_IDENTITY },
    });
    const body = prBody([{ id: "first", old: "Old one", new: "New one" }], { skipped: [] });
    const report = "Approving 1 strings:\n  first\n    Old one\n    -> New one";
    const text = `${report}\n\nPR title: Approve reviewed copy (1 string)\n\n${body}\nDry run: nothing changed.`;
    expect({ status: result.status, stderr: result.stderr, stdout: result.stdout }).toEqual({
      status: 0,
      stderr: "",
      stdout: `${text}\n`,
    });
    expect(git({ args: ["status", "--porcelain"], cwd: repo })).toBe("");
  });

  test("with no saved edits it says so and exits cleanly", () => {
    const repo = makeRepo();
    const { captured, io } = capture();
    main({ argv: ["--dry-run"], repoRoot: repo, io });
    expect(captured).toEqual({
      printed: ["No edited text in .copy-edits.json. Start pnpm dev:copy and press Alt+E."],
      errors: [],
      exit: [],
    });
  });

  test("an edit whose old text main no longer has fails with exit code 1", () => {
    const repo = makeRepo({
      edits: { version: 1, edits: { first: { old: "Stale", new: "New" } } },
    });
    const { captured, io } = capture();
    main({ argv: ["--dry-run"], repoRoot: repo, io });
    expect(captured).toEqual({
      printed: [],
      errors: [
        'No edit applies to origin/main; nothing to approve.\nfirst: changed on main since you edited it (now: "Old one")',
      ],
      exit: [1],
    });
  });
});
