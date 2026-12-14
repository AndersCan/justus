#!/usr/bin/env node
// Fails when a WORKAROUND(...)/LIMITATION(...) marker names a closed issue.
// Markers: WORKAROUND(ekrooh#45) / LIMITATION(#123); `#N` is AndersCan/justus.
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

export const REPOS: Record<string, string> = { "": "AndersCan/justus", ekrooh: "AndersCan/ekrooh" };
const MARKER = /\b(WORKAROUND|LIMITATION)\((ekrooh)?#(\d+)\)/g;

export interface Marker {
  line: number;
  marker: string;
  repo: string;
  number: number;
}

/** Returns [{ line, marker, repo, number }] for every marker in `text`. */
export function parseMarkers(text: string): Marker[] {
  const out: Marker[] = [];
  text.split("\n").forEach((lineText, i) => {
    for (const m of lineText.matchAll(MARKER)) {
      out.push({ line: i + 1, marker: m[0], repo: REPOS[m[2] ?? ""], number: Number(m[3]) });
    }
  });
  return out;
}

const SELF = /^scripts\/check-issue-refs\./;

interface FoundMarker extends Marker {
  file: string;
}

function scan(): FoundMarker[] {
  const files = execFileSync("git", ["ls-files", "-z"], { encoding: "utf8", maxBuffer: 1 << 28 })
    .split("\0")
    .filter((f) => f && !SELF.test(f) && f !== "pnpm-lock.yaml");
  const found: FoundMarker[] = [];
  for (const file of files) {
    let text: string;
    try {
      text = readFileSync(file, "utf8");
    } catch {
      continue;
    }
    if (text.includes("\0")) continue;
    for (const r of parseMarkers(text)) found.push({ file, ...r });
  }
  return found;
}

/** Returns the message of a thrown value. */
export function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** Returns the trimmed stderr of a failed child process, or the error message when stderr is empty. */
export function errorDetail(error: unknown): string {
  const stderr = error instanceof Error && "stderr" in error ? error.stderr : undefined;
  const text =
    typeof stderr === "string" || Buffer.isBuffer(stderr) ? stderr.toString().trim() : "";
  return text || errorMessage(error);
}

export interface IssueStateOptions {
  repo: string;
  number: number;
  runGh?: (args: string[]) => string;
}

export type IssueStateResult = { ok: true; state: string } | { ok: false; message: string };

function unsafeRunGh(args: string[]): string {
  return execFileSync("gh", args, { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
}

export function issueState(options: IssueStateOptions): IssueStateResult {
  const { repo, number, runGh = unsafeRunGh } = options;
  try {
    const out = runGh([
      "issue",
      "view",
      String(number),
      "-R",
      repo,
      "--json",
      "state",
      "-q",
      ".state",
    ]);
    return { ok: true, state: out.trim() };
  } catch (error: unknown) {
    return { ok: false, message: `cannot read ${repo}#${number}: ${errorDetail(error)}` };
  }
}

export interface StateOrUnknownOptions {
  report: (line: string) => void;
}

/** Returns the issue state, or "UNKNOWN" after passing the failure message to `options.report`. */
export function stateOrUnknown(result: IssueStateResult, options: StateOrUnknownOptions): string {
  if (result.ok) return result.state;
  options.report(`ERROR ${result.message}`);
  return "UNKNOWN";
}

function main(): void {
  const found = scan();
  const cache = new Map<string, string>();
  let failed = false;
  for (const f of found) {
    const key = `${f.repo}#${f.number}`;
    if (cache.has(key)) continue;
    const result = issueState({ repo: f.repo, number: f.number });
    cache.set(key, stateOrUnknown(result, { report: (line) => console.error(line) }));
  }
  for (const f of found) {
    const state = cache.get(`${f.repo}#${f.number}`);
    console.log(
      `${state === "OPEN" ? "ok    " : "FAIL  "}${f.file}:${f.line} ${f.marker} -> ${state}`,
    );
    if (state !== "OPEN") failed = true;
  }
  console.log(`${found.length} marker(s), ${cache.size} issue(s) checked.`);
  if (failed) {
    console.error(
      "\nA marker names a closed or unreadable issue. Remove the workaround, or re-open/re-file\n" +
        "the issue and update the marker. (Auth/network errors: set GH_TOKEN.)",
    );
    process.exit(1);
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) main();
