import { expect, test } from "vite-plus/test";
import { join, relative } from "node:path";
import { readdirSync, readFileSync, statSync } from "node:fs";

type Catalogue = Record<string, { text: string }>;

/**
 * e2e files that still match wording by text. Each one is removed from here in the
 * PR that migrates it to `copyText` / `byCopy` (e2e/copy.ts). Empty means done.
 */
export const PENDING: string[] = [
  "e2e/p2p/album-lifecycle.spec.ts",
  "e2e/p2p/archived-request.spec.ts",
  "e2e/p2p/ask-not-now.spec.ts",
  "e2e/p2p/ask-to-add.spec.ts",
  "e2e/p2p/batch-asleep.spec.ts",
  "e2e/p2p/batch-order.spec.ts",
  "e2e/p2p/delete-photo.spec.ts",
  "e2e/p2p/end-one-link.spec.ts",
  "e2e/p2p/handover-links.spec.ts",
  "e2e/p2p/handover.spec.ts",
  "e2e/p2p/holders.spec.ts",
  "e2e/p2p/invite-back.spec.ts",
  "e2e/p2p/join-flow.spec.ts",
  "e2e/p2p/leave-holders.spec.ts",
  "e2e/p2p/photo-wait.spec.ts",
  "e2e/p2p/remove-holders.spec.ts",
  "e2e/p2p/remove-told.spec.ts",
  "e2e/p2p/return-new-photos.spec.ts",
  "e2e/p2p/steps.ts",
  "e2e/p2p/taken-month.spec.ts",
  "e2e/p2p/viewer-holders.spec.ts",
  "e2e/p2p/who-added.spec.ts",
  "e2e/p2p/who-joined.spec.ts",
];

const ROOT = new URL("..", import.meta.url).pathname;
const STRING = /(["'`])((?:\\.|(?!\1).)*)\1/g;

/** Lines in `source` whose quoted strings equal a catalogue text (no placeholders, not `store.`). */
export function wordingMatches(source: string, catalogue: Catalogue): string[] {
  const idByText = new Map<string, string>();
  for (const [id, entry] of Object.entries(catalogue)) {
    if (id.startsWith("store.") || entry.text.includes("{")) continue;
    if (!idByText.has(entry.text)) idByText.set(entry.text, id);
  }
  const messages: string[] = [];
  const lines = source.split("\n");
  for (const [index, line] of lines.entries()) {
    if (line.trimEnd().endsWith("// not copy")) continue;
    for (const match of line.matchAll(STRING)) {
      const id = idByText.get(match[2]);
      const lineNumber = index + 1;
      if (id !== undefined) messages.push(`${lineNumber}: matches en.json "${id}"`);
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

test("placeholder texts, store texts and `// not copy` lines are not flagged", () => {
  const cat = {
    g: { text: "Hi {name}" },
    "store.title": { text: "Justus" },
    n: { text: "Done" },
  };
  expect(wordingMatches('x("Hi Ann"); y("Justus");', cat)).toEqual([]);
  expect(wordingMatches('x("Done"); // not copy', cat)).toEqual([]);
});

test("e2e files do not match catalogue wording by text outside PENDING", () => {
  const failures: string[] = [];
  for (const file of e2eFiles(join(ROOT, "e2e"))) {
    const rel = relative(ROOT, file);
    if (PENDING.includes(rel)) continue;
    for (const message of wordingMatches(readFileSync(file, "utf8"), catalogue)) {
      failures.push(`${rel}:${message}; use copyText/byCopy (e2e/copy.ts)`);
    }
  }
  expect(failures).toEqual([]);
});

test("copyText fills a catalogue text and refuses an unknown id", async () => {
  const { copyText } = await import("../e2e/copy.ts");
  expect(copyText("share_to_album.add_photos_to", { count: 2 })).toBe("Add 2 photos to");
  expect(() => copyText("no.such.id")).toThrow("Unknown copy id: no.such.id");
});
