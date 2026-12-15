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
