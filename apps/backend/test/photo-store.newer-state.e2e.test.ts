/** A `justus.json` that a newer Justus wrote is left alone. */
import * as nodeFs from "node:fs";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, it } from "vite-plus/test";
import { createHyperDriveStore } from "../src/adapters/hyper-drive-store.ts";
import { createPhotoStore, PhotoError } from "../src/photo-store.ts";
import { fakeStoreDeps } from "./fakes/fake-store-deps.ts";
import { makeTmpDir } from "./tmp-dirs.ts";

function realDeps(storageDir: string) {
  const cacheDir = join(storageDir, "cache");
  mkdirSync(cacheDir, { recursive: true });
  const drives = createHyperDriveStore(join(storageDir, "corestore"));
  return fakeStoreDeps({ storageDir, cacheDir, drives, fs: nodeFs });
}

it("refuses to open a saved state from a newer Justus and leaves the file alone", async () => {
  const dir = makeTmpDir("justus-rotate-");
  const file = join(dir, "justus.json");
  const text = JSON.stringify({ version: 3, name: "Me", folders: [], asks: [] });
  writeFileSync(file, text, "utf8");
  const store = createPhotoStore(realDeps(dir));
  await store.ready();
  const [e1] = await store.createFolder("Nope");
  expect(e1?.code).toBe(PhotoError.UPDATE_REQUIRED);
  expect(e1?.message).toBe("Update Justus to open your albums.");
  await expect(store.status()).rejects.toThrow("Update Justus to open your albums.");
  await expect(store.folders()).rejects.toThrow("Update Justus");
  await store.close();
  expect(readFileSync(file, "utf8")).toBe(text);
});
