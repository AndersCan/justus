import { type CopyParams, fill } from "../apps/web/src/copy/fill.ts";
import { readFileSync } from "node:fs";
import type { Locator, Page } from "@playwright/test";

/** The catalogue, read as text so e2e never depends on the app's module graph. */
const catalogue: Record<string, { text: string }> = JSON.parse(
  readFileSync(new URL("../apps/web/src/copy/en.json", import.meta.url), "utf8"),
);

function rawText(id: string): string {
  const entry = catalogue[id];
  if (!entry) throw new Error(`Unknown copy id: ${id}`);
  return entry.text;
}

/** The words for a catalogue id, with its placeholders filled from `params`. */
export function copyText(id: string, params?: CopyParams): string {
  return fill(rawText(id), params);
}

/** The span a `t(id)` call renders: `[data-copy-id]` inside the scope. */
export function byCopy(scope: Page | Locator, id: string): Locator {
  return scope.locator(`[data-copy-id="${id}"]`);
}
