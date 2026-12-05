import { describe, expect, it } from "vite-plus/test";
import { readdirSync, readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { join } from "node:path";

const OUT = join(import.meta.dirname, "design");

function isObject(x: unknown): x is Record<string, unknown> {
  return typeof x === "object" && x !== null;
}

function isStringRecord(x: unknown): x is Record<string, string> {
  if (!isObject(x)) return false;
  return Object.values(x).every((hashValue) => typeof hashValue === "string");
}

function isConfig(x: unknown): x is { components: string[] } {
  if (!isObject(x)) return false;
  const components = x.components;
  const isStringList = Array.isArray(components) && components.every((c) => typeof c === "string");
  return isStringList;
}

function isLock(x: unknown): x is { files: Record<string, string> } {
  if (!isObject(x)) return false;
  return isStringRecord(x.files);
}

function readJson(path: string): unknown {
  return JSON.parse(readFileSync(path, "utf8"));
}

describe("design.config.json and the synced lock", () => {
  it("lists every synced component file, and every listed component has a file and a matching hash", () => {
    const configJson = readJson(join(OUT, "..", "..", "..", "..", "design.config.json"));
    const lockJson = readJson(join(OUT, "design.lock.json"));
    if (!isConfig(configJson)) throw new Error("design.config.json has no components list");
    if (!isLock(lockJson)) throw new Error("design.lock.json has no files map");

    const onDisk: string[] = [];
    for (const file of readdirSync(join(OUT, "components"))) {
      if (file.endsWith(".ts")) onDisk.push(file.slice(0, -".ts".length));
    }
    expect([...configJson.components].sort()).toEqual(onDisk.sort());

    for (const name of configJson.components) {
      const key = `components/${name}.ts`;
      const hash = lockJson.files[key];
      expect(hash, key).toBeDefined();
      const actual = createHash("sha256")
        .update(readFileSync(join(OUT, key)))
        .digest("hex");
      expect(actual, key).toBe(hash);
    }
  });
});
