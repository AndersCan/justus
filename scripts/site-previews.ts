#!/usr/bin/env node
// Assembles the Pages site (main plus one preview per open same-repo pull request)
// from `site-pages` artifacts, and keeps one "Site preview" comment per pull request.
//   node scripts/site-previews.ts assemble <dir>
//   node scripts/site-previews.ts comment <site-previews.json> <siteUrl>
import { execFileSync } from "node:child_process";
import { appendFileSync, existsSync, readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

export const MARKER = "<!-- site-preview -->";
export const MAX_PREVIEWS = 20;

interface PullRequest {
  number: number;
  headRefName: string;
  headRefOid: string;
  isCrossRepository: boolean;
}

interface WorkflowRun {
  id: number;
  event: string;
  head_branch: string;
  head_sha: string;
  created_at: string;
  head_repository?: { full_name: string };
}

interface Preview {
  number: number;
  runId: number;
  sha: string;
  latest: boolean;
}

interface Expired {
  number: number;
  sha: string;
}

interface CommentPreview {
  number: number;
  sha: string;
  latest?: boolean;
}

interface PickSourcesOptions {
  repo: string;
  prs: PullRequest[];
  runs: WorkflowRun[];
}

interface CommentBodyOptions {
  siteUrl: string;
}

interface CommentWanted {
  body: string;
  expired: boolean;
}

interface CommentOptions {
  siteUrl: string;
}

function short(sha: string) {
  return sha.slice(0, 7);
}

function newestFirst(a: WorkflowRun, b: WorkflowRun) {
  return b.created_at.localeCompare(a.created_at);
}

/**
 * Picks the artifact sources. `prs` is `gh pr list --json number,headRefName,headRefOid,isCrossRepository`,
 * `runs` the `workflow_runs` of the successful `site-pages` runs.
 */
export function pickSources(options: PickSourcesOptions) {
  const { repo, prs, runs } = options;
  const own = runs.filter((run) => run.head_repository?.full_name === repo).sort(newestFirst);
  const mains = own
    .filter((run) => run.head_branch === "main" && run.event !== "pull_request")
    .map((run) => ({ runId: run.id, sha: run.head_sha }));
  const main = mains[0];

  const previews: Preview[] = [];
  const skipped: { number: number; reason: string }[] = [];
  const ordered = [...prs].sort((a, b) => b.number - a.number);
  for (const pr of ordered) {
    if (pr.isCrossRepository) {
      skipped.push({ number: pr.number, reason: "from a fork" });
      continue;
    }
    const run = own.find((r) => r.event === "pull_request" && r.head_branch === pr.headRefName);
    if (!run) {
      skipped.push({ number: pr.number, reason: "no successful build yet" });
      continue;
    }
    if (previews.length >= MAX_PREVIEWS) {
      skipped.push({ number: pr.number, reason: "more than 20 open pull requests" });
      continue;
    }
    previews.push({
      number: pr.number,
      runId: run.id,
      sha: run.head_sha,
      latest: run.head_sha === pr.headRefOid,
    });
  }
  previews.sort((a, b) => a.number - b.number);
  skipped.sort((a, b) => a.number - b.number);
  return { main, mains, previews, skipped };
}

/** The comment text for a live preview. `siteUrl` is the Pages root, with or without a trailing slash. */
export function commentBody(preview: CommentPreview, options: CommentBodyOptions) {
  const { siteUrl } = options;
  const root = siteUrl.endsWith("/") ? siteUrl : `${siteUrl}/`;
  const note = preview.latest === false ? " (the newest commit is still building or failed)" : "";
  return `${MARKER}\nSite preview of ${short(preview.sha)}${note}: ${root}pr/${preview.number}/flows/`;
}

export function expiredBody(sha: string) {
  return `${MARKER}\nNo site preview: the build of ${short(sha)} expired. Push a commit to rebuild it.`;
}

/**
 * `existing` is the body of the first comment starting with the marker (or undefined);
 * `wanted` is `{ body, expired }`.
 */
export function commentAction(existing: string | undefined, wanted: CommentWanted) {
  if (existing === undefined) return wanted.expired ? "none" : "create";
  return existing === wanted.body ? "none" : "update";
}

function unsafeRunGh(args: string[]): string {
  return execFileSync("gh", args, { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
}

const READ_TRIES = 3;

type GhRead = { ok: true; stdout: string } | { ok: false; error: unknown };

interface ReadGhOptions {
  args: string[];
  tries: number;
}

interface SettleReadOptions extends ReadGhOptions {
  result: GhRead;
}

/** Reads only: a retried POST could double up, so writes do not go through here. */
function unsafeGhJson(args: string[]) {
  return parseRead(unsafeReadGh({ args, tries: 1 }));
}

function parseRead(result: GhRead) {
  return result.ok ? JSON.parse(result.stdout) : unsafeThrow(result.error);
}

function unsafeThrow(error: unknown): never {
  throw error;
}

function unsafeReadGh(options: ReadGhOptions): GhRead {
  return settleRead({ ...options, result: unsafeTryGh(options.args) });
}

function unsafeTryGh(args: string[]): GhRead {
  try {
    return { ok: true, stdout: unsafeRunGh(args) };
  } catch (error: unknown) {
    return { ok: false, error };
  }
}

function settleRead(options: SettleReadOptions): GhRead {
  return options.result.ok || !isTransient({ error: options.result.error, tries: options.tries })
    ? options.result
    : retryRead(options);
}

interface IsTransientOptions {
  error: unknown;
  tries: number;
}

function isTransient(options: IsTransientOptions): boolean {
  return options.tries < READ_TRIES && /HTTP 5\d\d/.test(String(options.error));
}

function retryRead(options: ReadGhOptions): GhRead {
  return pausedThen({
    ms: 1000 * options.tries,
    next: () => unsafeReadGh({ args: options.args, tries: options.tries + 1 }),
  });
}

interface PausedThenOptions {
  ms: number;
  next: () => GhRead;
}

function pausedThen(options: PausedThenOptions): GhRead {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, options.ms);
  return options.next();
}

function repoName() {
  return (
    process.env.GITHUB_REPOSITORY ??
    unsafeGhJson(["repo", "view", "--json", "nameWithOwner"]).nameWithOwner
  );
}

function summary(line: string) {
  console.log(line);
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${line}\n`);
}

function assemble(dir: string) {
  const repo = repoName();
  const prs: PullRequest[] = unsafeGhJson([
    "pr",
    "list",
    "--repo",
    repo,
    "--state",
    "open",
    "--limit",
    "50",
    "--json",
    "number,headRefName,headRefOid,isCrossRepository",
  ]);
  function runsUrl(query: string) {
    return `repos/${repo}/actions/workflows/site-pages.yml/runs?${query}`;
  }
  const runs: WorkflowRun[] = [
    ...unsafeGhJson(["api", runsUrl("branch=main&status=success&per_page=10")]).workflow_runs,
  ];
  for (const pr of prs) {
    if (pr.isCrossRepository) continue;
    const branch = encodeURIComponent(pr.headRefName);
    runs.push(
      ...unsafeGhJson([
        "api",
        runsUrl(`branch=${branch}&event=pull_request&status=success&per_page=5`),
      ]).workflow_runs,
    );
  }
  const picked = pickSources({ repo, prs, runs });
  if (!picked.main) throw new Error("no successful site-pages build of main to publish");

  let mainSha;
  for (const candidate of picked.mains) {
    try {
      unsafeRunGh([
        "run",
        "download",
        String(candidate.runId),
        "--repo",
        repo,
        "--name",
        "site-dist",
        "--dir",
        dir,
      ]);
      mainSha = candidate.sha;
      break;
    } catch {
      summary(`main: build of ${short(candidate.sha)} expired, trying an older one`);
    }
  }
  if (mainSha === undefined) throw new Error("every recent site-pages build of main has expired");
  if (!existsSync(`${dir}/index.html`)) throw new Error(`${dir}/index.html is missing`);
  summary(`main: ${short(mainSha)}`);

  const live: Omit<Preview, "runId">[] = [];
  const expired: Expired[] = [];
  for (const preview of picked.previews) {
    try {
      unsafeRunGh([
        "run",
        "download",
        String(preview.runId),
        "--repo",
        repo,
        "--name",
        "site-dist",
        "--dir",
        `${dir}/pr/${preview.number}`,
      ]);
      live.push({ number: preview.number, sha: preview.sha, latest: preview.latest });
      summary(`#${preview.number}: preview of ${short(preview.sha)}`);
    } catch {
      expired.push({ number: preview.number, sha: preview.sha });
      summary(`#${preview.number}: build of ${short(preview.sha)} expired`);
    }
  }
  for (const skip of picked.skipped) summary(`#${skip.number}: no preview, ${skip.reason}`);
  writeFileSync("site-previews.json", `${JSON.stringify({ previews: live, expired }, null, 2)}\n`);
}

function comment(file: string, options: CommentOptions) {
  const repo = repoName();
  const { siteUrl } = options;
  const { previews, expired }: { previews: Omit<Preview, "runId">[]; expired: Expired[] } =
    JSON.parse(readFileSync(file, "utf8"));
  const wanted = [
    ...previews.map((p) => ({
      number: p.number,
      body: commentBody(p, { siteUrl }),
      expired: false,
    })),
    ...expired.map((p) => ({ number: p.number, body: expiredBody(p.sha), expired: true })),
  ];
  for (const want of wanted) {
    const comments: { id: number; body: string }[] = unsafeGhJson([
      "api",
      "--paginate",
      "--slurp",
      `repos/${repo}/issues/${want.number}/comments`,
    ]).flat();
    const found = comments.find((c) => c.body.startsWith(MARKER));
    const action = commentAction(found?.body, want);
    if (action === "create") {
      unsafeRunGh([
        "api",
        "-X",
        "POST",
        `repos/${repo}/issues/${want.number}/comments`,
        "-f",
        `body=${want.body}`,
      ]);
    } else if (action === "update" && found) {
      unsafeRunGh([
        "api",
        "-X",
        "PATCH",
        `repos/${repo}/issues/comments/${found.id}`,
        "-f",
        `body=${want.body}`,
      ]);
    }
    console.log(`#${want.number}: ${action}`);
  }
}

export function main(argv: string[]) {
  const [command, ...rest] = argv;
  if (command === "assemble" && rest.length === 1) return assemble(rest[0]);
  if (command === "comment" && rest.length === 2) return comment(rest[0], { siteUrl: rest[1] });
  throw new Error("usage: site-previews.ts assemble <dir> | comment <json> <siteUrl>");
}

if (process.argv[1] === fileURLToPath(import.meta.url)) main(process.argv.slice(2));
