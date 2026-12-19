import { describe, expect, test } from "vite-plus/test";
import { applyEdits, catalogueText } from "./copy-pr-lib.ts";
import type { CopyEntry } from "./copy-pr-lib.ts";

/** The catalogue as en.json holds it: ‑ escapes stay escaped in unrelated entries. */
const RAW_CATALOGUE = [
  "{",
  '  "a.minute": {',
  '    "text": "10\\u2011minute"',
  "  },",
  '  "b.hour": {',
  '    "text": "1\\u2011hour",',
  '    "status": "reviewed"',
  "  },",
  '  "c.day": {',
  '    "text": "1\\u2011day"',
  "  }",
  "}",
  "",
].join("\n");

interface SplitOptions {
  id: string;
}

/** Splits catalogue text into the lines outside the entry `id` and that entry's own block. */
function splitEntry(text: string, options: SplitOptions): { outside: string[]; block: string[] } {
  const lines = text.split("\n");
  const start = lines.indexOf(`  "${options.id}": {`);
  let end = start + 1;
  while (lines[end] !== "  }" && lines[end] !== "  },") end += 1;
  return {
    outside: [...lines.slice(0, start), ...lines.slice(end + 1)],
    block: lines.slice(start, end + 1),
  };
}

describe("approving one catalogue entry", () => {
  test("changes only the approved entry's lines and keeps other lines' bytes", () => {
    const parsed: Record<string, CopyEntry> = JSON.parse(RAW_CATALOGUE);
    const { next } = applyEdits(parsed, {
      editsFile: {
        version: 1,
        edits: { "b.hour": { old: "1‑hour", new: "1 hour" } },
      },
    });

    const before = splitEntry(RAW_CATALOGUE, { id: "b.hour" });
    const after = splitEntry(catalogueText(next), { id: "b.hour" });

    expect({ outside: after.outside, block: after.block }).toEqual({
      outside: before.outside,
      block: ['  "b.hour": {', '    "text": "1 hour",', '    "status": "approved"', "  },"],
    });
  });
});

describe("escaping characters that draw nothing or do not break", () => {
  const cases: Array<[string, string, string]> = [
    ["no-break space", " ", "\\u00a0"],
    ["ogham space mark", " ", "\\u1680"],
    ["en quad", " ", "\\u2000"],
    ["hair space", " ", "\\u200a"],
    ["zero width space (Cf)", "​", "\\u200b"],
    ["narrow no-break space", " ", "\\u202f"],
    ["medium mathematical space", " ", "\\u205f"],
    ["ideographic space", "　", "\\u3000"],
    ["non-breaking hyphen", "‑", "\\u2011"],
    ["line separator", " ", "\\u2028"],
    ["paragraph separator", " ", "\\u2029"],
    ["byte order mark (Cf)", "﻿", "\\ufeff"],
    ["tag Latin small letter g (Cf, astral)", "\u{E0067}", "\\udb40\\udc67"],
  ];

  test.each(cases)("%s is written as \\u escapes", (_name, char, escape) => {
    const entry = { text: `a${char}b`, status: "approved" };
    const text = catalogueText({ "x.id": entry });
    expect(text).toContain(`"text": "a${escape}b"`);
    expect(JSON.parse(text)).toEqual({ "x.id": entry });
  });
});
