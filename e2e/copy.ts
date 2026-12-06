import { type CopyParams, fill } from "../apps/web/src/copy/fill.ts";
import type { Locator, Page } from "@playwright/test";
import { readFileSync } from "node:fs";

/** The catalogue, read as text so e2e never depends on the app's module graph. */
const catalogue: Record<string, { text: string }> = JSON.parse(
  readFileSync(new URL("../apps/web/src/copy/en.json", import.meta.url), "utf8"),
);

const PLACEHOLDER = /\{(\w+)(?:\?([^:}]*):([^}]*))?\}/g;

function rawText(id: string): string {
  const entry = catalogue[id];
  if (!entry) throw new Error(`Unknown copy id: ${id}`);
  return entry.text;
}

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** The words for a catalogue id, with its placeholders filled from `params`. */
export function copyText(id: string, params?: CopyParams): string {
  return fill(rawText(id), params);
}

/** The element a view tags with `data-copy-id` (a `t(id)` span) inside `scope`. */
export function byCopy(scope: Page | Locator, id: string): Locator {
  return scope.locator(`[data-copy-id="${id}"]`);
}

/**
 * A pattern for the words of a catalogue id: literal text is escaped, a filled
 * placeholder is its value, an unfilled `{x}` matches anything, and `{n?a:b}`
 * matches either branch. Not anchored, so it matches inside a longer text.
 */
export function copyRx(id: string, params?: CopyParams): RegExp {
  const raw = rawText(id);
  let source = "";
  let last = 0;
  for (const match of raw.matchAll(PLACEHOLDER)) {
    const [whole, name, one, other] = match;
    source += escapeRegExp(raw.slice(last, match.index));
    if (params?.[name] !== undefined) source += escapeRegExp(fill(whole, params));
    else if (one !== undefined) source += `(?:${escapeRegExp(one)}|${escapeRegExp(other ?? "")})`;
    else source += ".+?";
    last = match.index + whole.length;
  }
  source += escapeRegExp(raw.slice(last));
  return new RegExp(source);
}
