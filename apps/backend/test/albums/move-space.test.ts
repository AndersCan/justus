import { describe, expect, it } from "vite-plus/test";
import { SPARE_BYTES, freeBytesIn, missingMoveSpace } from "../../src/albums/move-space.ts";
import type { Drive } from "../../src/ports/drive-store.ts";
import { addFakeNode, createFakeDriveStore, createFakeHub } from "../fakes/fake-world.ts";

async function setup() {
  const hub = createFakeHub();
  const drives = createFakeDriveStore({ hub, node: addFakeNode(hub) });
  const drive = await drives.openOwn("folder/a");
  await drive.put("/photos/x.jpg", new Uint8Array(1000));
  return { drives, drive };
}

async function* nothing() {}

async function* partial() {
  yield { path: "/photos/a.jpg", size: 300, metadata: {} };
  throw new Error("unreadable");
}

/** A drive whose listing yields one 300-byte photo and then throws. */
function unreadable(real: Drive): Drive {
  return {
    ...real,
    list(dir: string) {
      return dir === "/photos" ? partial() : nothing();
    },
  };
}

describe("missingMoveSpace", () => {
  it("returns undefined when the free space fits the copy plus spare", async () => {
    const { drive } = await setup();
    const free = 1000 + SPARE_BYTES;
    expect(await missingMoveSpace({ sources: [{ drive }], freeBytes: () => free })).toBeUndefined();
  });

  it("gives both numbers when one byte short", async () => {
    const { drive } = await setup();
    const free = 1000 + SPARE_BYTES - 1;
    expect(await missingMoveSpace({ sources: [{ drive }], freeBytes: () => free })).toEqual({
      neededBytes: 1000 + SPARE_BYTES,
      freeBytes: free,
    });
  });

  it("does not count removed ids", async () => {
    const { drive } = await setup();
    await drive.put("/photos/y.jpg", new Uint8Array(500));
    const free = 500 + SPARE_BYTES - 1;
    expect(
      await missingMoveSpace({
        sources: [{ drive, without: new Set(["x"]) }],
        freeBytes: () => free,
      }),
    ).toEqual({ neededBytes: 500 + SPARE_BYTES, freeBytes: free });
  });

  it("adds up two sources", async () => {
    const { drives, drive } = await setup();
    const other = await drives.openOwn("folder/b");
    await other.put("/photos/y.jpg", new Uint8Array(500));
    const free = 1500 + SPARE_BYTES - 1;
    expect(
      await missingMoveSpace({
        sources: [{ drive }, { drive: other }],
        freeBytes: () => free,
      }),
    ).toEqual({ neededBytes: 1500 + SPARE_BYTES, freeBytes: free });
  });

  it("an empty album always fits", async () => {
    const { drives } = await setup();
    const empty = await drives.openOwn("folder/empty");
    expect(
      await missingMoveSpace({ sources: [{ drive: empty }], freeBytes: () => 0 }),
    ).toBeUndefined();
  });

  it("unknown free space is never short", async () => {
    const { drive } = await setup();
    expect(
      await missingMoveSpace({ sources: [{ drive }], freeBytes: () => undefined }),
    ).toBeUndefined();
  });

  it("a drive whose list throws counts what was listed so far", async () => {
    const { drive } = await setup();
    const free = 300 + SPARE_BYTES - 1;
    expect(
      await missingMoveSpace({ sources: [{ drive: unreadable(drive) }], freeBytes: () => free }),
    ).toEqual({ neededBytes: 300 + SPARE_BYTES, freeBytes: free });
  });
});

describe("freeBytesIn", () => {
  it("multiplies numeric bavail by bsize", () => {
    const fs = { statfsSync: () => ({ bavail: 3, bsize: 4096 }) };
    expect(freeBytesIn(fs, "/data")).toBe(3 * 4096);
  });

  it("accepts bigint fields", () => {
    const fs = { statfsSync: () => ({ bavail: 10n, bsize: 4096n }) };
    expect(freeBytesIn(fs, "/data")).toBe(40960);
  });

  it("returns undefined when statfs throws", () => {
    const fs = {
      statfsSync: () => {
        throw new Error("no statfs");
      },
    };
    expect(freeBytesIn(fs, "/data")).toBeUndefined();
  });
});
