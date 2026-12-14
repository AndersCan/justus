import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { expect, test } from "vite-plus/test";

function breaking(bullets: string) {
  return `# Breaking changes\n\nintro\n\n## Unreleased · peer protocol 4\n\n${bullets}\n\n## old · peer protocol 1\n\n- x\n`;
}

function repo() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "peer-protocol-"));
  function git(...args: string[]) {
    return execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", ...args], {
      cwd: dir,
    });
  }
  function run() {
    return spawnSync("node", ["scripts/check-peer-protocol.mjs"], { cwd: dir, encoding: "utf8" });
  }
  fs.mkdirSync(path.join(dir, "scripts"));
  fs.mkdirSync(path.join(dir, "apps/backend/src"), { recursive: true });
  fs.copyFileSync(
    "scripts/check-peer-protocol.mjs",
    path.join(dir, "scripts/check-peer-protocol.mjs"),
  );
  fs.writeFileSync(
    path.join(dir, "apps/backend/src/versions.ts"),
    "export const PEER_PROTOCOL = 4;\n",
  );
  fs.writeFileSync(path.join(dir, "BREAKING.md"), breaking("- a"));
  git("init", "-q");
  git("add", ".");
  git("commit", "-qm", "x");
  return { dir, git, run };
}

test("CLI: no release tag exits 1", () => {
  const { run } = repo();
  const result = run();
  expect({ status: result.status, stderr: result.stderr }).toEqual({
    status: 1,
    stderr:
      "check-peer-protocol: No release tags found. Fetch them (git fetch --tags) and run again.\n",
  });
});

test("CLI: a bullet added to the section a tag shipped fails, naming PEER_PROTOCOL = 5", () => {
  const { dir, git, run } = repo();
  git("tag", "v0.3.0");
  expect(run().status).toBe(0);
  fs.writeFileSync(path.join(dir, "BREAKING.md"), breaking("- a\n- b"));
  const result = run();
  expect({ status: result.status, stderr: result.stderr }).toEqual({
    status: 1,
    stderr: `check-peer-protocol: Peer protocol 4 already shipped in v0.3.0. A change to a file on a drive needs a new one: set PEER_PROTOCOL = 5 in apps/backend/src/versions.ts and add "## Unreleased · peer protocol 5" above the first section in BREAKING.md.\n`,
  });
});
