// Checks PEER_PROTOCOL and the first BREAKING.md section against the last release. It does not read drive files: a drive-file change needs a raise by hand.
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const VERSIONS_FILE = "apps/backend/src/versions.ts";

/** PEER_PROTOCOL in versions.ts; a missing file (before the number existed) counts as 1. */
export function protocolOf(versionsTs: string | undefined): number {
  if (versionsTs === undefined) return 1;
  const match = /export const PEER_PROTOCOL = (\d+);/.exec(versionsTs);
  return match ? Number(match[1]) : 1;
}

interface Section {
  protocol: number;
  body: string;
}

/**
 * The first `## ` section of BREAKING.md: its protocol and body (trailing space trimmed).
 * A shipped section is headed `## Protocol N (vX.Y.Z)`; an unreleased one `## Unreleased · peer protocol N`.
 */
export function firstSection(breakingMd: string): Section | undefined {
  const start = breakingMd.search(/^## /m);
  if (start === -1) return undefined;
  const rest = breakingMd.slice(start);
  const afterHeading = rest.slice(3);
  const next = afterHeading.search(/^## /m);
  const section = next === -1 ? rest : rest.slice(0, next + 3);
  const newline = section.indexOf("\n");
  const heading = newline === -1 ? section : section.slice(0, newline);
  const match = /^## .* · peer protocol (\d+)\b|^## Protocol (\d+) \(v\d+\.\d+\.\d+\)$/.exec(
    heading,
  );
  if (!match) return undefined;
  const body = newline === -1 ? "" : section.slice(newline + 1);
  return { protocol: Number(match[1] ?? match[2]), body: body.trimEnd() };
}

/** The newest `vX.Y.Z` tag by number; other tags are ignored. */
export function latestRelease(tags: string[]): string | undefined {
  let best: string | undefined;
  let bestParts: number[] = [];
  for (const tag of tags) {
    if (!/^v\d+\.\d+\.\d+$/.test(tag)) continue;
    const numbers = tag.slice(1);
    const parts = numbers.split(".");
    let newer = best === undefined;
    for (let index = 0; index < 3 && !newer; index++) {
      const here = Number(parts[index]);
      const there = bestParts[index];
      if (here !== there) {
        newer = here > there;
        break;
      }
    }
    if (newer) {
      best = tag;
      bestParts = parts.map(Number);
    }
  }
  return best;
}

/**
 * `protocol`: PEER_PROTOCOL now. `top`: first BREAKING.md section now.
 * `released`: { tag, protocol, top } at the latest release tag, `top` being its first section.
 */
interface ProblemsInput {
  protocol: number;
  top: Section | undefined;
  released: { tag: string; protocol: number; top: Section | undefined };
}

export function problems(options: ProblemsInput): string[] {
  const { protocol, top, released } = options;
  if (top === undefined) {
    return [`BREAKING.md must start with a section "## Unreleased · peer protocol ${protocol}".`];
  }
  if (top.protocol !== protocol) {
    return [
      `BREAKING.md's first section says peer protocol ${top.protocol}, but ${VERSIONS_FILE} has PEER_PROTOCOL = ${protocol}. Make them the same.`,
    ];
  }
  if (released.protocol === protocol && released.top?.body !== top.body) {
    return [
      `Peer protocol ${protocol} already shipped in ${released.tag}. A change to a file on a drive needs a new one: set PEER_PROTOCOL = ${protocol + 1} in ${VERSIONS_FILE} and add "## Unreleased · peer protocol ${protocol + 1}" above the first section in BREAKING.md.`,
    ];
  }
  return [];
}

interface GitOptions {
  root: string;
  args: string[];
}

function git(options: GitOptions): string {
  const { root, args } = options;
  return execFileSync("git", args, {
    cwd: root,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "ignore"],
  });
}

interface GitShowOptions {
  root: string;
  tag: string;
  file: string;
}

function gitShow(options: GitShowOptions): string | undefined {
  const { root, tag, file } = options;
  try {
    return git({ root, args: ["show", `${tag}:${file}`] });
  } catch {
    return undefined;
  }
}

function main(): void {
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
  const tag = latestRelease(git({ root, args: ["tag", "-l", "v*"] }).split("\n"));
  if (tag === undefined) {
    console.error(
      "check-peer-protocol: No release tags found. Fetch them (git fetch --tags) and run again.",
    );
    process.exit(1);
  }
  const protocol = protocolOf(fs.readFileSync(path.join(root, VERSIONS_FILE), "utf8"));
  const top = firstSection(fs.readFileSync(path.join(root, "BREAKING.md"), "utf8"));
  const oldBreaking = gitShow({ root, tag, file: "BREAKING.md" });
  const released = {
    tag,
    protocol: protocolOf(gitShow({ root, tag, file: VERSIONS_FILE })),
    top: oldBreaking === undefined ? undefined : firstSection(oldBreaking),
  };
  const found = problems({ protocol, top, released });
  if (found.length > 0) {
    for (const line of found) console.error(`check-peer-protocol: ${line}`);
    process.exit(1);
  }
  console.log(
    `check-peer-protocol: peer protocol ${protocol}, last release ${tag} shipped ${released.protocol}`,
  );
}

if (process.argv[1] === fileURLToPath(import.meta.url)) main();
