import { expect, test } from "vite-plus/test";
import { join, relative } from "node:path";
import { readdirSync, readFileSync, statSync } from "node:fs";

type Catalogue = Record<string, { text: string }>;

const ROOT = new URL("..", import.meta.url).pathname;
const STRING = /(["'`])((?:\\.|(?!\1).)*)\1/g;
/** The alternation group of a regex literal, `/^(a|b)$/` or `/(a|b)/`. */
const REGEX_ALTERNATION = /\/\^?\(([^()/]*\|[^()/]*)\)\$?\//g;

interface Wording {
  id: string;
  text: string;
}

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/**
 * A catalogue text as a whole-string pattern. A `{name}` placeholder matches nothing, one or
 * two words, a `{count?:s}` suffix matches any word ending, so long test titles do not match.
 * Undefined for `store.` texts and for texts with no words of their own (`{name}`).
 */
function wordingPattern(wording: Wording): RegExp | undefined {
  if (wording.id.startsWith("store.")) return undefined;
  let source = "";
  let words = "";
  const tokens = [...wording.text.matchAll(/\{([^}]*)\}|[^{]+/g)];
  for (const [index, token] of tokens.entries()) {
    if (token[1] === undefined) {
      source += escapeRegExp(token[0]);
      words += token[0];
    } else if (token[1].includes("?")) {
      source += "\\S*";
    } else {
      // A trailing placeholder may be filled with "" (`{note}`), so it may match nothing;
      // mid-text it always has words, which keeps "Connecting to …" from matching "Connecting to {name}…".
      source += index === tokens.length - 1 ? "(?:\\S+(?: \\S+)?)?" : "\\S+(?: \\S+)?";
    }
  }
  if (!/\p{L}/u.test(words)) return undefined;
  return new RegExp(`^${source}$`, "u");
}

/** Patterns per catalogue, built once: the guard scans every e2e file against the same catalogue. */
const compiled = new WeakMap<Catalogue, [string, RegExp][]>();
function compiledWording(catalogue: Catalogue): [string, RegExp][] {
  let patterns = compiled.get(catalogue);
  if (patterns === undefined) {
    patterns = [];
    for (const [id, entry] of Object.entries(catalogue)) {
      const pattern = wordingPattern({ id, text: entry.text });
      if (pattern !== undefined) patterns.push([id, pattern]);
    }
    compiled.set(catalogue, patterns);
  }
  return patterns;
}

/** A value of a `state` field, as in `{ state: "connected" }`: a name in the code, which no person reads. */
const STATE_VALUE = /\bstate(?::| ===) (["'])\w+\1/g;

/** Lines in `source` whose quoted strings equal a catalogue text, filled or not (not `store.`). */
function wordingMatches(source: string, catalogue: Catalogue): string[] {
  const patterns = compiledWording(catalogue);
  const messages: string[] = [];
  const lines = source.split("\n");
  for (const [index, fullLine] of lines.entries()) {
    const line = fullLine.replaceAll(STATE_VALUE, "");
    const candidates = [...line.matchAll(STRING)].map((match) => match[2]);
    // A regex literal such as /^(Send invite link|Copy invite link)$/ names each alternative as wording.
    for (const match of line.matchAll(REGEX_ALTERNATION)) {
      candidates.push(...match[1].split("|"));
    }
    for (const candidate of candidates) {
      const hit = patterns.find(([, pattern]) => pattern.test(candidate));
      const lineNumber = index + 1;
      if (hit !== undefined) messages.push(`${lineNumber}: matches en.json "${hit[0]}"`);
    }
  }
  return messages;
}

/** Folders whose specs never look for the app's text by its words. */
const WORDLESS = ["hub", "device", "video-encoder"];

function e2eFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) {
      return WORDLESS.includes(name) ? [] : e2eFiles(path);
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

test("a state in the code is not wording, and a text beside it still is", () => {
  const cat = { c: { text: "connected" } };
  expect(wordingMatches('x({ state: "connected" }); link.state === "connected";', cat)).toEqual([]);
  expect(wordingMatches('x({ state: "connected" }, "connected");', cat)).toEqual([
    '1: matches en.json "c"',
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

test("e2e files do not match catalogue wording by text", () => {
  const failures: string[] = [];
  for (const file of e2eFiles(join(ROOT, "e2e"))) {
    const rel = relative(ROOT, file);
    for (const message of wordingMatches(readFileSync(file, "utf8"), catalogue)) {
      failures.push(`${rel}:${message}; use copyText (e2e/copy.ts)`);
    }
  }
  expect(failures).toEqual([]);
  // Scans every e2e file against every catalogue text, which takes longer than the default 5 s.
}, 30_000);

test("copyText fills a catalogue text and refuses an unknown id", async () => {
  const { copyText } = await import("../e2e/copy.ts");
  expect(copyText("share_to_album.add_photos_to", { count: 2 })).toBe("Add 2 photos to");
  expect(() => copyText("no.such.id")).toThrow("Unknown copy id: no.such.id");
});

test("a quoted literal equal to a catalogue text with an empty placeholder is flagged", () => {
  expect(wordingMatches('await b.getByText("Archived (1)");', catalogue)).toEqual([
    '1: matches en.json "albums.archived_2"',
  ]);
});

test("catalogue wording in a regex literal alternation is flagged", () => {
  const cat = { s: { text: "Send invite link" }, c: { text: "Copy invite link" } };
  expect(
    wordingMatches("getByRole('button', { name: /^(Send invite link|Copy invite link)$/ });", cat),
  ).toEqual(['1: matches en.json "s"', '1: matches en.json "c"']);
});
