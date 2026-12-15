import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, expect, test } from "vite-plus/test";

const repo = "AndersCan/justus";
const script = fileURLToPath(new URL("./site-previews.ts", import.meta.url));

/**
 * Answers the gh calls assemble makes. A run id listed in cfg.failures fails its download
 * with the given stderr; every other download writes an index.html into --dir.
 */
const stub = `#!/usr/bin/env node
const { mkdirSync, writeFileSync } = require("node:fs");
const args = process.argv.slice(2);
const cfg = JSON.parse(process.env.STUB_CFG);
const line = args.join(" ");
if (args[0] === "pr") console.log(JSON.stringify(cfg.prs));
else if (args[0] === "run" && args[1] === "download") {
  const failure = cfg.failures[args[2]];
  if (failure) {
    process.stderr.write(failure.stderr);
    process.exit(1);
  }
  const dir = args[args.indexOf("--dir") + 1];
  mkdirSync(dir, { recursive: true });
  writeFileSync(dir + "/index.html", "x");
} else if (line.includes("/runs?")) {
  console.log(JSON.stringify({ workflow_runs: cfg.runs.filter((r) => line.includes("branch=" + r.head_branch + "&")) }));
}
`;

const dirs: string[] = [];
afterAll(() => {
  for (const dir of dirs) rmSync(dir, { recursive: true, force: true });
});

function setup(config: object) {
  const dir = mkdtempSync(join(tmpdir(), "sp-download-"));
  dirs.push(dir);
  writeFileSync(join(dir, "gh"), stub, { mode: 0o755 });
  const env = {
    ...process.env,
    PATH: `${dir}:${process.env.PATH}`,
    GITHUB_REPOSITORY: repo,
    GITHUB_STEP_SUMMARY: "",
    STUB_CFG: JSON.stringify(config),
  };
  const result = spawnSync("node", [script, "assemble", "out"], {
    cwd: dir,
    env,
    encoding: "utf8",
  });
  const file = join(dir, "site-previews.json");
  const written = existsSync(file) ? JSON.parse(readFileSync(file, "utf8")) : undefined;
  return { result, written };
}

const mainRun = {
  id: 10,
  event: "push",
  head_branch: "main",
  head_sha: "aaaaaaa1",
  created_at: "2026-11-08T00:00:10Z",
  head_repository: { full_name: repo },
};
const previewRun = {
  id: 30,
  event: "pull_request",
  head_branch: "feat",
  head_sha: "ccc3333cccc",
  created_at: "2026-11-08T00:00:30Z",
  head_repository: { full_name: repo },
};
const pullRequests = [
  { number: 7, headRefName: "feat", headRefOid: "ccc3333cccc", isCrossRepository: false },
];

test("a network error while downloading a preview is not recorded as expired", () => {
  const { written } = setup({
    prs: pullRequests,
    runs: [mainRun, previewRun],
    failures: { 30: { stderr: "error connecting to api.github.com: ECONNRESET\n" } },
  });
  // Either assemble fails without writing a summary, or the preview is left out of expired.
  expect(written?.expired ?? []).toEqual([]);
});

test("a preview whose artifact is missing is recorded as expired", () => {
  const { written } = setup({
    prs: pullRequests,
    runs: [mainRun, previewRun],
    failures: { 30: { stderr: "no artifact matches any of the names or patterns provided\n" } },
  });
  expect(written.expired).toEqual([{ number: 7, sha: "ccc3333cccc" }]);
});
