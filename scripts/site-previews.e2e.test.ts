import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, describe, expect, test } from "vite-plus/test";
import { commentBody, MARKER } from "./site-previews.ts";

const repo = "AndersCan/justus";

describe("assemble and comment with a stubbed gh", () => {
  const script = fileURLToPath(new URL("./site-previews.ts", import.meta.url));
  const stub = `#!/usr/bin/env node
const { appendFileSync, mkdirSync, readFileSync, writeFileSync } = require("node:fs");
const args = process.argv.slice(2);
appendFileSync(process.env.STUB_LOG, JSON.stringify(args) + "\\n");
const cfg = JSON.parse(process.env.STUB_CFG);
const line = args.join(" ");
if (args[0] === "pr") console.log(JSON.stringify(cfg.prs));
else if (args[0] === "run") {
  const id = args[2];
  if (cfg.expired.includes(Number(id))) process.exit(1);
  const dir = args[args.indexOf("--dir") + 1];
  mkdirSync(dir, { recursive: true });
  writeFileSync(dir + "/index.html", "x");
} else if (line.includes("/runs?")) {
  const q = line.slice(line.indexOf("?") + 1);
  console.log(JSON.stringify({ workflow_runs: cfg.runs.filter((r) => q.includes("branch=" + r.head_branch + "&")) }));
} else if (line.includes("/comments")) {
  const reads = readFileSync(process.env.STUB_LOG, "utf8").split("\\n").filter((l) => l.includes("/comments") && !l.includes("POST")).length;
  if (cfg.http503 && reads <= cfg.http503) {
    console.error("gh: No server is currently available to service your request. (HTTP 503)");
    process.exit(1);
  }
  if (cfg.http404) {
    console.error("gh: Not Found (HTTP 404)");
    process.exit(1);
  }
  console.log(JSON.stringify([cfg.comments ?? []]));
}
`;
  const dirs: string[] = [];
  afterAll(() => {
    for (const dir of dirs) rmSync(dir, { recursive: true, force: true });
  });
  function setup(config: object) {
    const dir = mkdtempSync(join(tmpdir(), "sp-"));
    dirs.push(dir);
    writeFileSync(join(dir, "gh"), stub, { mode: 0o755 });
    const env = {
      ...process.env,
      PATH: `${dir}:${process.env.PATH}`,
      GITHUB_REPOSITORY: repo,
      STUB_LOG: join(dir, "log"),
      STUB_CFG: JSON.stringify(config),
      GITHUB_STEP_SUMMARY: "",
    };
    writeFileSync(join(dir, "log"), "");
    function exec(...args: string[]) {
      return spawnSync("node", [script, ...args], { cwd: dir, env, encoding: "utf8" });
    }
    function calls() {
      const entries: string[][] = [];
      for (const line of readFileSync(join(dir, "log"), "utf8").trim().split("\n")) {
        const entry: string[] = JSON.parse(line);
        entries.push(entry);
      }
      return entries;
    }
    return { dir, exec, calls };
  }
  interface MainRunOptions {
    sha: string;
  }
  function mainRun(id: number, options: MainRunOptions) {
    const minute = String(id).padStart(2, "0");
    return {
      id,
      event: "push",
      head_branch: "main",
      head_sha: options.sha,
      created_at: `2026-11-08T00:00:${minute}Z`,
      head_repository: { full_name: repo },
    };
  }

  test("falls back to an older main build when the newest artifact expired", () => {
    const { dir, exec } = setup({
      prs: [],
      expired: [20],
      runs: [mainRun(10, { sha: "aaaaaaa1" }), mainRun(20, { sha: "bbbbbbb2" })],
    });
    const result = exec("assemble", "out");
    expect({ status: result.status, stdout: result.stdout }).toEqual({
      status: 0,
      stdout: "main: build of bbbbbbb expired, trying an older one\nmain: aaaaaaa\n",
    });
    expect(readFileSync(join(dir, "out/index.html"), "utf8")).toBe("x");
  });

  test("fails clearly when every main build expired", () => {
    const { exec } = setup({ prs: [], expired: [10], runs: [mainRun(10, { sha: "aaaaaaa1" })] });
    const result = exec("assemble", "out");
    const errors = result.stderr.split("\n").filter((line) => line.startsWith("Error:"));
    expect({ status: result.status, errors }).toEqual({
      status: 1,
      errors: ["Error: every recent site-pages build of main has expired"],
    });
  });

  test("queries main and each pull request branch on its own and records previews", () => {
    const prRun = {
      ...mainRun(30, { sha: "ccccccc3" }),
      event: "pull_request",
      head_branch: "feat",
    };
    const { dir, exec, calls } = setup({
      prs: [
        { number: 7, headRefName: "feat", headRefOid: "ddddddd4", isCrossRepository: false },
        { number: 8, headRefName: "fork", headRefOid: "e", isCrossRepository: true },
      ],
      expired: [],
      runs: [mainRun(10, { sha: "aaaaaaa1" }), prRun],
    });
    expect(exec("assemble", "out").status).toBe(0);
    const apiCalls = calls().filter((call) => call[0] === "api");
    const urls = apiCalls.map((call) => call[1]);
    expect(urls).toEqual([
      `repos/${repo}/actions/workflows/site-pages.yml/runs?branch=main&status=success&per_page=10`,
      `repos/${repo}/actions/workflows/site-pages.yml/runs?branch=feat&event=pull_request&status=success&per_page=5`,
    ]);
    const json = JSON.parse(readFileSync(join(dir, "site-previews.json"), "utf8"));
    expect(json).toEqual({
      previews: [{ number: 7, sha: "ccccccc3", latest: false }],
      expired: [],
    });
  });

  function writePreviews(dir: string) {
    writeFileSync(
      join(dir, "p.json"),
      JSON.stringify({ previews: [{ number: 7, sha: "ccccccc3", latest: true }], expired: [] }),
    );
  }
  function isRead(call: string[]) {
    return call.some((arg) => arg.includes("/comments")) && !call.includes("POST");
  }

  test("a read answered with HTTP 503 is tried again", () => {
    const stubbed = setup({ comments: [], http503: 1 });
    writePreviews(stubbed.dir);
    const out = stubbed.exec("comment", "p.json", "https://x.io/");
    expect({ status: out.status, stdout: out.stdout }).toEqual({
      status: 0,
      stdout: "#7: create\n",
    });
    expect(stubbed.calls().filter(isRead).length).toBe(2);
  });

  test("a read answered with another error is not tried again", () => {
    const stubbed = setup({ comments: [], http404: true });
    writePreviews(stubbed.dir);
    const out = stubbed.exec("comment", "p.json", "https://x.io/");
    expect(out.status).not.toBe(0);
    expect(stubbed.calls().filter(isRead).length).toBe(1);
  });

  test("a read that keeps answering HTTP 503 gives up after three tries", () => {
    const stubbed = setup({ comments: [], http503: 99 });
    writePreviews(stubbed.dir);
    const out = stubbed.exec("comment", "p.json", "https://x.io/");
    expect(out.status).not.toBe(0);
    expect(stubbed.calls().filter(isRead).length).toBe(3);
  }, 20000);

  test("comment creates, updates and leaves matching comments alone", () => {
    const body = commentBody(
      { number: 7, sha: "ccccccc3", latest: true },
      { siteUrl: "https://x.io/" },
    );
    function writePreviews(dir: string) {
      writeFileSync(
        join(dir, "p.json"),
        JSON.stringify({ previews: [{ number: 7, sha: "ccccccc3", latest: true }], expired: [] }),
      );
    }
    const created = setup({ comments: [] });
    writePreviews(created.dir);
    const createOut = created.exec("comment", "p.json", "https://x.io/");
    const posted = created.calls().some((c) => c.includes("POST"));
    expect({ stdout: createOut.stdout, posted }).toEqual({ stdout: "#7: create\n", posted: true });

    const updated = setup({ comments: [{ id: 5, body: `${MARKER}\nold` }] });
    writePreviews(updated.dir);
    const updateOut = updated.exec("comment", "p.json", "https://x.io/");
    const patched = updated.calls().some((c) => c.includes("PATCH"));
    expect({ stdout: updateOut.stdout, patched }).toEqual({
      stdout: "#7: update\n",
      patched: true,
    });

    const same = setup({ comments: [{ id: 5, body }] });
    writePreviews(same.dir);
    const out = same.exec("comment", "p.json", "https://x.io/");
    const writes = same.calls().some((c) => c.includes("POST") || c.includes("PATCH"));
    expect({ stdout: out.stdout, writes }).toEqual({ stdout: "#7: none\n", writes: false });
  });
});
