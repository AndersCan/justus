import { expect, test } from "vite-plus/test";
import { join, relative } from "node:path";
import { readdirSync, readFileSync, statSync } from "node:fs";

type Catalogue = Record<string, { text: string }>;

/**
 * e2e files that still match wording by text. Each one is removed from here in the
 * PR that migrates it to `copyText` (e2e/copy.ts). Empty means done.
 */
const PENDING: string[] = [
  "e2e/p2p/album-lifecycle.spec.ts",
  "e2e/p2p/archived-request.spec.ts",
  "e2e/p2p/ask-not-now.spec.ts",
  "e2e/p2p/ask-to-add.spec.ts",
  "e2e/p2p/batch-asleep.spec.ts",
  "e2e/p2p/batch-order.spec.ts",
  "e2e/p2p/delete-album-dropped.spec.ts",
  "e2e/p2p/delete-photo.spec.ts",
  "e2e/p2p/end-one-link.spec.ts",
  "e2e/p2p/holders.spec.ts",
  "e2e/p2p/invite-back.spec.ts",
  "e2e/p2p/leave-holders.spec.ts",
  "e2e/p2p/link-only.spec.ts",
  "e2e/p2p/photo-wait.spec.ts",
  "e2e/p2p/remove-friend-albums.spec.ts",
  "e2e/p2p/remove-holders.spec.ts",
  "e2e/p2p/remove-told.spec.ts",
  "e2e/p2p/return-new-photos.spec.ts",
  "e2e/p2p/same-name.spec.ts",
  "e2e/p2p/stale-clipboard.spec.ts",
  "e2e/p2p/taken-month.spec.ts",
  "e2e/p2p/viewer-holders.spec.ts",
  "e2e/p2p/who-added.spec.ts",
  "e2e/p2p/who-is-in.spec.ts",
  "e2e/p2p/who-joined.spec.ts",
  "e2e/p2p/zz-new-from.spec.ts",
];

const ROOT = new URL("..", import.meta.url).pathname;
const STRING = /(["'`])((?:\\.|(?!\1).)*)\1/g;

interface Wording {
  id: string;
  text: string;
}

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/**
 * A catalogue text as a whole-string pattern. A `{name}` placeholder matches one or two
 * words, a `{count?:s}` suffix matches any word ending, so long test titles do not match.
 * Undefined for `store.` texts and for texts with no words of their own (`{name}`).
 */
function wordingPattern(wording: Wording): RegExp | undefined {
  if (wording.id.startsWith("store.")) return undefined;
  let source = "";
  let words = "";
  for (const token of wording.text.matchAll(/\{([^}]*)\}|[^{]+/g)) {
    if (token[1] === undefined) {
      source += escapeRegExp(token[0]);
      words += token[0];
    } else {
      source += token[1].includes("?") ? "\\S*" : "\\S+(?: \\S+)?";
    }
  }
  if (!/\p{L}/u.test(words)) return undefined;
  return new RegExp(`^${source}$`, "u");
}

/** Lines in `source` whose quoted strings equal a catalogue text, filled or not (not `store.`). */
function wordingMatches(source: string, catalogue: Catalogue): string[] {
  const patterns: [string, RegExp][] = [];
  for (const [id, entry] of Object.entries(catalogue)) {
    const pattern = wordingPattern({ id, text: entry.text });
    if (pattern !== undefined) patterns.push([id, pattern]);
  }
  const messages: string[] = [];
  const lines = source.split("\n");
  for (const [index, line] of lines.entries()) {
    for (const match of line.matchAll(STRING)) {
      const hit = patterns.find(([, pattern]) => pattern.test(match[2]));
      const lineNumber = index + 1;
      if (hit !== undefined) messages.push(`${lineNumber}: matches en.json "${hit[0]}"`);
    }
  }
  return messages;
}

function e2eFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) {
      return name === "hub" || name === "device" ? [] : e2eFiles(path);
    }
    return /\.(ts|mjs)$/.test(name) ? [path] : [];
  });
}

const catalogue: Catalogue = JSON.parse(
  readFileSync(join(ROOT, "apps/web/src/copy/en.json"), "utf8"),
);

test("a wording matcher finds a catalogue text in a quoted string", () => {
  const twoIds = { a: { text: "Skip" }, b: { text: "Skip" } };
  expect(wordingMatches('await page.getByText("Skip");', twoIds)).toEqual([
    '1: matches en.json "a"',
  ]);
});

test("a placeholder text matches its filled wording", () => {
  const cat = { g: { text: "Hi {name}" }, n: { text: "Add {count} photo{count?:s} to" } };
  expect(wordingMatches('x("Hi Ann"); y("Add 2 photos to");', cat)).toEqual([
    '1: matches en.json "g"',
    '1: matches en.json "n"',
  ]);
});

test("a trailing // not copy comment does not exempt a catalogue text on the line", () => {
  const twoIds = { a: { text: "Skip" } };
  expect(wordingMatches('await page.getByText("Skip"); // not copy', twoIds)).toEqual([
    '1: matches en.json "a"',
  ]);
});

test("store texts and texts with no words of their own are not flagged", () => {
  const cat = {
    "store.title": { text: "Justus" },
    p: { text: "{name}" },
    q: { text: "{name}, {presence}" },
  };
  expect(wordingMatches('x("Justus"); y("Ann"); z("Ann, here");', cat)).toEqual([]);
});

test("e2e files do not match catalogue wording by text outside PENDING", () => {
  const failures: string[] = [];
  for (const file of e2eFiles(join(ROOT, "e2e"))) {
    const rel = relative(ROOT, file);
    if (PENDING.includes(rel)) continue;
    for (const message of wordingMatches(readFileSync(file, "utf8"), catalogue)) {
      failures.push(`${rel}:${message}; use copyText (e2e/copy.ts)`);
    }
  }
  expect(failures).toEqual([]);
});

test("copyText fills a catalogue text and refuses an unknown id", async () => {
  const { copyText } = await import("../e2e/copy.ts");
  expect(copyText("share_to_album.add_photos_to", { count: 2 })).toBe("Add 2 photos to");
  expect(() => copyText("no.such.id")).toThrow("Unknown copy id: no.such.id");
});
