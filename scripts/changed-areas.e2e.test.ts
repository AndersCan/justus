import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { expect, onTestFinished, test } from "vite-plus/test";

const SCRIPT = path.resolve("scripts/changed-areas.ts");
const ALL =
  "backend=true\ne2e=true\npeers=true\nviewer=true\nencoder=true\ndesktop=true\nandroid=true\n";

function repo() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "changed-areas-"));
  onTestFinished(() => fs.rmSync(dir, { recursive: true, force: true }));
  function git(...args: string[]) {
    const identity = ["-c", "user.name=t", "-c", "user.email=t@t"];
    return execFileSync("git", [...identity, ...args], { cwd: dir, encoding: "utf8" }).trim();
  }
  function commit(file: string) {
    fs.mkdirSync(path.join(dir, path.dirname(file)), { recursive: true });
    fs.writeFileSync(path.join(dir, file), `text of ${file}\n`);
    git("add", ".");
    git("commit", "-qm", file);
    return git("rev-parse", "HEAD");
  }
  function run(...shas: string[]) {
    const result = spawnSync("node", [SCRIPT, ...shas], { cwd: dir, encoding: "utf8" });
    return { status: result.status, stdout: result.stdout };
  }
  git("init", "-q");
  return { commit, git, run };
}

test("CLI: only the branch's own files count, not what the base got since", () => {
  const { commit, git, run } = repo();
  const start = commit("apps/backend/src/store.ts");
  const base = commit("packages/core/src/index.ts");
  git("checkout", "-q", "-b", "topic", start);
  const head = commit("docs/ünusual name.md");
  expect(run(base, head)).toEqual({ status: 0, stdout: ALL.replaceAll("true", "false") });
});

test("CLI: a file moved into docs still counts at the path it left", () => {
  const { commit, git, run } = repo();
  const base = commit("apps/backend/src/notes.ts");
  git("mv", "apps/backend", "docs");
  git("commit", "-qm", "move");
  expect(run(base, git("rev-parse", "HEAD"))).toEqual({ status: 0, stdout: ALL });
});

test("CLI: an unknown commit fails and names no job to skip", () => {
  const { commit, run } = repo();
  const head = commit("docs/a.md");
  const result = run("0".repeat(40), head);
  expect(result.status).not.toBe(0);
  expect(result.stdout).toBe("");
});
