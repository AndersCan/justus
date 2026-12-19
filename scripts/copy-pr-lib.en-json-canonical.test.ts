import { readFileSync } from "node:fs";
import { describe, expect, test } from "vite-plus/test";
import { catalogueText } from "./copy-pr-lib.ts";
import type { CopyEntry } from "./copy-pr-lib.ts";

const EN_JSON = new URL("../apps/web/src/copy/en.json", import.meta.url);

describe("en.json bytes", () => {
  test("en.json is the canonical catalogueText of its own content", () => {
    const text = readFileSync(EN_JSON, "utf8");
    const parsed: Record<string, CopyEntry> = JSON.parse(text);

    expect(
      catalogueText(parsed) === text,
      "apps/web/src/copy/en.json is not in copy:pr canonical form. Run the copy script (copy:pr) so untouched entries keep their bytes, instead of hand-editing it.",
    ).toBe(true);
  });
});
