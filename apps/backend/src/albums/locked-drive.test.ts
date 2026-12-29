import { describe, expect, it } from "vite-plus/test";
import { PhotoError } from "../photo-error.ts";
import { lockedDrive } from "./locked-drive.ts";

function lockedAlbumDrive() {
  return lockedDrive({ key: "aa", discoveryKey: "bb" });
}

describe("locked drive", () => {
  it("reads as empty", async () => {
    const albumDrive = lockedAlbumDrive();
    const entries = [];
    for await (const entry of albumDrive.list("/")) entries.push(entry);
    expect({
      key: albumDrive.key,
      discoveryKey: albumDrive.discoveryKey,
      has: await albumDrive.has("a.jpg"),
      bytes: await albumDrive.readBytes("a.jpg"),
      small: await albumDrive.readSmall("a.json", 10),
      download: await albumDrive.download("a.jpg", { timeoutMs: 1 }),
      index: await albumDrive.fetchIndex({ timeoutMs: 1 }),
      stats: albumDrive.stats(),
      version: albumDrive.version(),
      entries,
    }).toEqual({
      key: "aa",
      discoveryKey: "bb",
      has: false,
      bytes: undefined,
      small: undefined,
      download: "missing",
      index: "nothing",
      stats: { length: 0, peers: 0 },
      version: 0,
      entries: [],
    });
    expect(albumDrive.onChange(() => {})).toBeTypeOf("function");
    await expect(albumDrive.update()).resolves.toBeUndefined();
  });

  it("has nothing for a peer, deleted nothing and clears nothing", async () => {
    const albumDrive = lockedAlbumDrive();
    const wait = { timeoutMs: 1 };
    expect(await albumDrive.heldByPeer("a.jpg", wait)).toBe("unknown");
    expect(await albumDrive.deletedSince(0, { dir: "/photos", ...wait })).toEqual([]);
    expect(await albumDrive.clearEveryVersion(["a"], wait)).toEqual([null, { cleared: 0 }]);
  });

  it("refuses every write with the invalid key error", async () => {
    const albumDrive = lockedAlbumDrive();
    const otherDrive = lockedAlbumDrive();
    const bytes = new Uint8Array([1]);
    await expect(albumDrive.put("a.jpg", bytes)).rejects.toThrow(PhotoError.INVALID_KEY);
    await expect(albumDrive.del("a.jpg")).rejects.toThrow(PhotoError.INVALID_KEY);
    await expect(albumDrive.clear("a.jpg")).rejects.toThrow(PhotoError.INVALID_KEY);
    await expect(albumDrive.copyTo("a.jpg", otherDrive, { timeoutMs: 1 })).rejects.toThrow(
      PhotoError.INVALID_KEY,
    );
    expect(() => albumDrive.writeStream("a.jpg")).toThrow(PhotoError.INVALID_KEY);
  });

  it("returns error values from keepOnly and clearDeleted", async () => {
    const albumDrive = lockedAlbumDrive();
    const [keepError] = await albumDrive.keepOnly("a.jpg");
    const [clearError] = await albumDrive.clearDeleted({ timeoutMs: 1 });
    expect({ keep: keepError?.message, clear: clearError?.message }).toEqual({
      keep: PhotoError.INVALID_KEY,
      clear: PhotoError.INVALID_KEY,
    });
  });
});
