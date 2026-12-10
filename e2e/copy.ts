import { type CopyParams, fill } from "../apps/web/src/copy/fill.ts";
import { readFileSync } from "node:fs";

/** The catalogue, read as text so e2e never depends on the app's module graph. */
const catalogue: Record<string, { text: string }> = JSON.parse(
  readFileSync(new URL("../apps/web/src/copy/en.json", import.meta.url), "utf8"),
);

function rawText(id: string): string {
  const entry = catalogue[id];
  if (!entry) throw new Error(`Unknown copy id: ${id}`);
  return entry.text;
}

/**
 * The words for a catalogue id, with its placeholders filled from `params`. A placeholder
 * with no param throws: fill would leave `{name}` in the text, and a negative e2e check
 * (toHaveCount(0)) would then pass on a misspelled param.
 */
export function copyText(id: string, params?: CopyParams): string {
  const text = rawText(id);
  for (const [, name] of text.matchAll(/\{(\w+)(?:\?[^:}]*:[^}]*)?\}/g)) {
    if (params?.[name] === undefined) throw new Error(`Copy id ${id} needs param: ${name}`);
  }
  return fill(text, params);
}
