import { expect, it } from "vite-plus/test";
import { join } from "node:path";
import { readFileSync } from "node:fs";

/** Characters that draw nothing or do not break: a reviewer can only see them as \uXXXX. */
const UNSEEN = /[\p{Cf}\u00A0\u1680\u2000-\u200A\u202F\u205F\u3000\u2011\u2028\u2029]/gu;

function escapeUnits(char: string): string {
  let escaped = "";
  // One \uXXXX per UTF-16 code unit: a tag character is a surrogate pair.
  for (const unit of char.split("")) {
    const hex = unit.charCodeAt(0).toString(16).padStart(4, "0");
    escaped += `\\u${hex}`;
  }
  return escaped;
}

it("en.json is 2-space JSON with no id twice and its unseen characters escaped", () => {
  const text = readFileSync(join(import.meta.dirname, "en.json"), "utf8");
  const json = JSON.stringify(JSON.parse(text), undefined, 2);
  const canonical = json.replace(UNSEEN, escapeUnits);
  expect(text === `${canonical}\n`).toBe(true);
});
