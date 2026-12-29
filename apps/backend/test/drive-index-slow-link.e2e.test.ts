/** The file index of a large album over a slow connection. Real Corestore and Hypercore. */
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, expect, it } from "vite-plus/test";
import { createHyperDriveStore } from "../src/adapters/hyper-drive-store.ts";
import type { Drive } from "../src/ports/drive-store.ts";
import { slowLink } from "./slow-link.ts";

const undo: (() => unknown)[] = [];
afterEach(async () => {
  for (const step of undo.splice(0).reverse()) await step();
});

function store() {
  const dir = mkdtempSync(join(tmpdir(), "slow-index-"));
  const made = createHyperDriveStore(dir);
  undo.push(async () => {
    await made.close();
    rmSync(dir, { recursive: true, force: true });
  });
  return made;
}

const PHOTOS = 900;

/** A copy of an album of which nothing but its length is here, over 25 kB/s. */
async function copyOfLargeAlbum() {
  const [holder, reader] = [store(), store()];
  const album = await holder.openOwn("album");
  await album.put("/device.json", Buffer.from("d"));
  for (let i = 0; i < PHOTOS; i++) await album.put(`/photos/${i}.jpg`, Buffer.from("p"));
  const link = slowLink(holder, reader, { mbit: 0.2, delayMs: 100 });
  undo.push(() => link.cut());
  const [failed, copy] = await reader.open(album.key, { timeoutMs: 20_000 });
  if (failed) throw failed;
  await expect.poll(() => copy.version(), { timeout: 20_000 }).toBeGreaterThan(PHOTOS);
  return { copy, link };
}

/** How many photos a page can list now. */
async function photosHere(copy: Drive): Promise<number> {
  let count = 0;
  try {
    for await (const _ of copy.list("/photos", { wait: false, older: true })) count++;
  } catch {
    // No version of the album can be read whole yet.
    return 0;
  }
  return count;
}

it("goes on for as long as parts come, and a page can list more and more", async () => {
  const { copy } = await copyOfLargeAlbum();
  // Parts come in bursts, with up to 6 s between them.
  const timeoutMs = 12_000;
  const startedAt = Date.now();
  const counts: number[] = [];
  let isListing = false;
  async function listNow(): Promise<void> {
    if (isListing) return;
    isListing = true;
    counts.push(await photosHere(copy));
    isListing = false;
  }
  function onMore(): boolean {
    void listNow();
    return true;
  }
  const got = await copy.fetchIndex({ timeoutMs, onMore });
  expect(got).toBe("fetched");
  expect(Date.now() - startedAt).toBeGreaterThan(timeoutMs);
  // Long before the last part came, a good part of the photos is there.
  expect(counts[Math.floor(counts.length / 2)]).toBeGreaterThan(PHOTOS / 10);
  expect(counts).toEqual(counts.toSorted((one, other) => one - other));
  expect(await photosHere(copy)).toBe(PHOTOS);
}, 120_000);

it("ends when nothing comes any more", async () => {
  const { copy, link } = await copyOfLargeAlbum();
  let parts = 0;
  const fetching = copy.fetchIndex({ timeoutMs: 8_000, onMore: () => ++parts > 0 });
  await expect.poll(() => parts, { timeout: 10_000 }).toBeGreaterThan(0);
  link.cut();
  expect(await fetching).toBe("timedOut");
}, 60_000);
