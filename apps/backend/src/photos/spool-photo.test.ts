import { Readable } from "node:stream";
import { expect, it } from "vite-plus/test";
import type { RangeRead } from "../ports/drive-store";
import { endWhenUnwanted, openPhoto, type PhotoSource } from "./spool-photo";

const MAX_BYTES = 10;

interface FakeSourceOptions {
  size: number;
  /** How many reads end without an answer first: the photo's phone is away. */
  awayFor?: number;
}

/** A photo on another phone; `fetches` counts the reads that ask for its bytes. */
function photoOf(options: FakeSourceOptions) {
  const { size, awayFor = 0 } = options;
  const seen = { reads: 0, fetches: 0 };
  const source: PhotoSource = {
    readRange({ start, end }): Promise<RangeRead> {
      seen.reads += 1;
      if (seen.reads <= awayFor) return Promise.resolve({ kind: "timedOut" });
      if (start >= size) return Promise.resolve({ kind: "outside", size, metadata: {} });
      seen.fetches += 1;
      const stream = Readable.from([]);
      return Promise.resolve({ kind: "open", size, metadata: {}, start, end, stream });
    },
  };
  return { source, seen };
}

function wanted() {
  return true;
}

it("refuses a photo over the limit before any of it is fetched", async () => {
  const { source, seen } = photoOf({ size: MAX_BYTES + 1 });
  const opening = openPhoto(source, { maxBytes: MAX_BYTES, waitMs: 1, isWanted: wanted });
  await expect(opening).rejects.toThrow("photo too large");
  expect(seen.fetches).toBe(0);
});

it("opens a photo of exactly the limit", async () => {
  const { source } = photoOf({ size: MAX_BYTES });
  const opened = await openPhoto(source, { maxBytes: MAX_BYTES, waitMs: 1, isWanted: wanted });
  expect(opened).not.toBe("empty");
});

it("keeps waiting for a phone that is away and opens the photo when it is back", async () => {
  const { source, seen } = photoOf({ size: 5, awayFor: 20 });
  await openPhoto(source, { maxBytes: MAX_BYTES, waitMs: 1, isWanted: wanted });
  expect(seen).toEqual({ reads: 22, fetches: 1 });
});

it("stops waiting once nobody wants the photo", async () => {
  const { source, seen } = photoOf({ size: 5, awayFor: Infinity });
  const opening = openPhoto(source, {
    maxBytes: MAX_BYTES,
    waitMs: 1,
    isWanted: () => seen.reads < 3,
  });
  await expect(opening).rejects.toThrow("nobody waits");
  expect(seen).toEqual({ reads: 3, fetches: 0 });
});

it("ends a photo that stopped arriving once nobody wants it", async () => {
  const stream = new Readable({ read() {} });
  const ended = new Promise((resolve) => stream.on("error", resolve));
  let isWanted = true;
  const stopLooking = endWhenUnwanted(stream, { everyMs: 10, isWanted: () => isWanted });
  await new Promise((resolve) => setTimeout(resolve, 50));
  expect(stream.destroyed).toBe(false);
  isWanted = false;
  expect(await ended).toMatchObject({ message: "nobody waits for the photo any more" });
  stopLooking();
});

it("lets a photo that still arrives finish although nobody waits for it", async () => {
  const stream = new Readable({ read() {} });
  const stopLooking = endWhenUnwanted(stream, { everyMs: 60, isWanted: () => false });
  for (let piece = 0; piece < 20; piece++) {
    stream.push(new Uint8Array(1));
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  expect(stream.destroyed).toBe(false);
  stopLooking();
});
