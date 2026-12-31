import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, test } from "vite-plus/test";

/**
 * simdle-native stays out of the apps: with quickbit-native present, nothing calls it.
 * quickbit's JavaScript stand-in must still work without it (patches/simdle-universal@1.1.2.patch).
 */

const root = join(dirname(fileURLToPath(import.meta.url)), "../..");
const requireFromRoot = createRequire(join(root, "package.json"));

test("the lockfile has no simdle-native package", () => {
  expect(readFileSync(join(root, "pnpm-lock.yaml"), "utf8")).not.toMatch(/simdle-native@\d/);
});

test("quickbit's JavaScript stand-in finds bits without simdle-native", () => {
  const quickbit = requireFromRoot("quickbit-universal/fallback");
  const field = new Uint8Array(4096);
  quickbit.set(field, 20_000, true);
  const index = quickbit.Index.from(field, field.byteLength);
  expect({
    first: quickbit.findFirst(field, true, 0),
    skipsEmptyStart: index.skipFirst(false, 0) > 0,
    isSet: quickbit.get(field, 20_000),
  }).toEqual({ first: 20_000, skipsEmptyStart: true, isSet: true });
});
