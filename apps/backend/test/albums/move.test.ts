import { randomBytes } from "node:crypto";
import { describe, expect, it } from "vite-plus/test";
import type { Drive, DriveStore } from "../../src/ports/drive-store.ts";
import {
  addFakeNode,
  createFakeDriveStore,
  createFakeHub,
  type FakeHub,
  setFakeNodeConnected,
} from "../fakes/fake-world.ts";
import {
  MAX_EARLIER,
  clearMovedPhotos,
  copyEarlierAdmin,
  copyOwnEntries,
  holdsAllPhotos,
  moveAlbum,
} from "../../src/albums/move.ts";
import { copyAlbumEntries } from "../../src/rotate-album.ts";
import { ensureHoldingMarker, markHeld } from "../../src/photos/holders.ts";
import { type AlbumKey, parseEarlier } from "../../src/membership/records.ts";

const M = "b".repeat(64);
const N = "c".repeat(64);
const V = "d".repeat(64);
const GONE = "e".repeat(64);
const device = Buffer.from(JSON.stringify({ name: "Anna" }));
const json = (value: unknown) => Buffer.from(JSON.stringify(value));

/** A connected phone on a fresh hub, with the hub itself for checks on what each drive was opened with. */
function phoneWithHub(): { hub: FakeHub; drives: DriveStore } {
  const hub = createFakeHub();
  const node = addFakeNode(hub);
  setFakeNodeConnected({ hub, node, connected: true });
  return { hub, drives: createFakeDriveStore({ hub, node }) };
}

function phone(): DriveStore {
  return phoneWithHub().drives;
}

/** A fresh album key: 32 random bytes as `key`, 8 random bytes as the 16-hex `id`. */
function freshKey(): AlbumKey {
  return { id: randomBytes(8).toString("hex"), key: randomBytes(32).toString("hex") };
}

async function oldAlbum(drives: DriveStore) {
  const drive = await drives.openOwn("folder/f1");
  await drive.put("/photos/a.jpg", Buffer.from("photo-a"));
  await drive.put("/thumbs/a.jpg", Buffer.from("thumb-a"));
  await drive.put("/folder.json", json({ version: 1, name: "Trip" }));
  await drive.put(
    "/removed.json",
    json({
      version: 1,
      removed: {
        [`${M}:1`]: { memberKey: M, removedAt: 1 },
        [`${GONE}:1`]: { memberKey: GONE, removedAt: 2 },
      },
    }),
  );
  return drive;
}

const remaining = {
  members: { [M]: { key: M, name: "Ben", addedAt: 1 }, [N]: { key: N, name: "Cy", addedAt: 2 } },
  viewers: { [V]: { key: V, name: "Vi", addedAt: 3, keptVersion: 7 } },
};

const run = (drives: DriveStore, old: Drive, over: Record<string, unknown> = {}) =>
  moveAlbum(
    { drives, log: () => {} },
    {
      record: { id: "f1", name: "Trip" },
      oldDrive: old,
      remaining,
      removedKey: GONE,
      device: async () => device,
      inviteCode: "code-2",
      ...over,
    },
  );

const read = async (drive: Drive, path: string) =>
  JSON.parse((await drive.readSmall(path, 1e6)) ?? "null");

describe("moveAlbum", () => {
  async function adaDrive(drives: DriveStore) {
    const ada = await drives.openOwn("ada");
    await ada.put("/photos/one.jpg", Buffer.from("one"), { metadata: { sha256: "x1" } });
    await ada.put("/thumbs/one.jpg", Buffer.from("t1"));
    await ada.put("/photos/two.jpg", Buffer.from("two"));
    await ada.put("/thumbs/two.jpg", Buffer.from("t2"));
    return ada;
  }

  it("copies an earlier Admin's kept photos to a drive of its own and lists that one", async () => {
    const drives = phone();
    const old = await oldAlbum(drives);
    const ada = await adaDrive(drives);
    const [err, moved] = await run(drives, old, {
      record: { id: "f1", name: "Trip", earlier: [{ key: ada.key, name: "Ada" }] },
      earlierAdmins: [{ drive: ada }],
    });
    expect(err, "admin copy: succeeds").toBeNull();
    const copy = await drives.openOwn("folder/f1/m1/a0");
    expect(moved!.earlierAdmins, "admin copy: key").toEqual([copy.key]);
    expect(
      moved!.earlier.map((e: { key: string }) => e.key),
      "admin copy: listed, original not",
    ).toContain(copy.key);
    expect(moved!.earlier.map((e: { key: string }) => e.key)).not.toContain(ada.key);
    expect(moved!.earlier.find((e: { key: string }) => e.key === copy.key)?.name).toBe("Ada");
    expect(Buffer.from((await copy.readBytes("/photos/one.jpg")) ?? []).toString()).toBe("one");
    expect(Buffer.from((await copy.readBytes("/thumbs/two.jpg")) ?? []).toString()).toBe("t2");
  });

  it("leaves out a photo the album removed from the copy", async () => {
    const drives = phone();
    const old = await oldAlbum(drives);
    const ada = await adaDrive(drives);
    await old.put("/removed.json", json({ version: 1, removed: { [`${ada.key}:two`]: 1 } }));
    const [err] = await run(drives, old, {
      record: { id: "f1", name: "Trip", earlier: [{ key: ada.key, name: "Ada" }] },
      earlierAdmins: [{ drive: ada }],
    });
    expect(err).toBeNull();
    const copy = await drives.openOwn("folder/f1/m1/a0");
    expect(await copy.readBytes("/photos/two.jpg")).toBeUndefined();
    expect(await copy.readBytes("/thumbs/two.jpg")).toBeUndefined();
    expect(await copy.readBytes("/photos/one.jpg")).toBeDefined();
  });

  it("keeps the original as a source when one photo cannot be fetched, and the move still works", async () => {
    const drives = phone();
    const old = await oldAlbum(drives);
    const ada = await adaDrive(drives);
    const real = ada.copyTo.bind(ada);
    ada.copyTo = async (path, ...rest) =>
      path === "/photos/two.jpg" ? "timedOut" : real(path, ...rest);
    const [err, moved] = await run(drives, old, {
      record: { id: "f1", name: "Trip", earlier: [{ key: ada.key, name: "Ada" }] },
      earlierAdmins: [{ drive: ada }],
    });
    expect(err, "incomplete: move succeeds").toBeNull();
    expect(moved!.earlierAdmins).toEqual([ada.key]);
    expect(moved!.earlier.map((e: { key: string }) => e.key)).toContain(ada.key);
  });

  it("carries the Admin's record of held photos to the new drive", async () => {
    const drives = phone();
    const old = await oldAlbum(drives);
    await ensureHoldingMarker(old);
    await markHeld(old, "p1");
    const [err, moved] = await run(drives, old);
    expect(err, "move: succeeds").toBeNull();
    const target = await drives.openOwn("folder/f1/m1");
    expect(target.key).toBe(moved!.shareKey);
    expect(await target.readSmall("/holding.json", 1e6), "move: marker").toBe('{"version":1}');
    const ids: string[] = [];
    for await (const e of target.list("/held")) ids.push(e.path);
    expect(ids, "move: held entry").toEqual(["/held/p1"]);
  });

  it("copies the Admin's photos and writes the six files on a new drive", async () => {
    const drives = phone();
    const old = await oldAlbum(drives);
    const [err, moved] = await run(drives, old);
    expect(err, "move: succeeds").toBeNull();
    expect(moved!.shareKey, "move: new key").not.toBe(old.key);
    expect(moved).toMatchObject({
      driveKey: moved!.shareKey,
      invite: { code: "code-2" },
      moves: 1,
    });
    const target = await drives.openOwn("folder/f1/m1");
    expect(target.key, "move: lands on folder/<id>/m<n>").toBe(moved!.shareKey);
    expect(
      Buffer.from((await target.readBytes("/photos/a.jpg")) ?? []).toString(),
      "move: photo",
    ).toBe("photo-a");
    expect(
      Buffer.from((await target.readBytes("/thumbs/a.jpg")) ?? []).toString(),
      "move: thumb",
    ).toBe("thumb-a");
    expect(await target.readSmall("/device.json", 1e6), "move: device").toBe(device.toString());
    expect(await read(target, "/folder.json"), "move: name").toEqual({ version: 1, name: "Trip" });
    expect(await read(target, "/viewers.json"), "move: no Viewers").toEqual({
      version: 1,
      viewers: {},
    });
    expect(await read(target, "/members.json"), "move: empty registry").toEqual({
      version: 1,
      members: {},
    });
    expect(
      Object.keys((await read(target, "/removed.json")).removed),
      "move: tombstones of remaining only",
    ).toEqual([`${M}:1`]);
    expect(
      parseEarlier((await target.readSmall("/earlier.json", 1e6)) ?? null),
      "move: earlier",
    ).toEqual(moved!.earlier);
  });

  it("lists remaining people's drives, keeps keptVersion, and never the removed one", async () => {
    const drives = phone();
    const old = await oldAlbum(drives);
    const [, moved] = await run(drives, old, {
      record: {
        id: "f1",
        name: "Trip",
        earlier: [
          { key: GONE, name: "Ben" },
          { key: "f".repeat(64), name: "Old" },
        ],
      },
    });
    expect(moved!.earlier, "move: earlier list").toEqual([
      { key: "f".repeat(64), name: "Old" },
      { key: M, name: "Ben" },
      { key: N, name: "Cy" },
      { key: V, name: "Vi", keptVersion: 7 },
    ]);
  });

  it("a second move uses the next namespace", async () => {
    const drives = phone();
    const old = await oldAlbum(drives);
    const [err, moved] = await run(drives, old, { record: { id: "f1", name: "Trip", moves: 1 } });
    expect(err).toBeNull();
    expect(moved!.moves).toBe(2);
    expect((await drives.openOwn("folder/f1/m2")).key).toBe(moved!.shareKey);
  });

  it("never lists the old drive or the new drive as a source", async () => {
    const drives = phone();
    const old = await oldAlbum(drives);
    const target = await drives.openOwn("folder/f1/m1");
    const [, moved] = await run(drives, old, {
      record: { id: "f1", name: "Trip", earlier: [{ key: old.key, name: "Self" }] },
      remaining: {
        members: { ...remaining.members, [target.key]: { key: target.key, name: "T", addedAt: 4 } },
        viewers: remaining.viewers,
      },
    });
    const keys = moved!.earlier.map((e: { key: string }) => e.key);
    expect(keys, "move: old drive not a source").not.toContain(old.key);
    expect(keys, "move: new drive not a source").not.toContain(target.key);
    expect(keys, "move: others stay").toEqual([M, N, V]);
  });

  it("a Viewer without keptVersion is not a source", async () => {
    const drives = phone();
    const old = await oldAlbum(drives);
    const [, moved] = await run(drives, old, {
      remaining: { members: {}, viewers: { [V]: { key: V, name: "Vi", addedAt: 3 } } },
    });
    expect(moved!.earlier).toEqual([]);
  });

  it("caps the earlier list, keeping the earliest sources first", async () => {
    const drives = phone();
    const old = await oldAlbum(drives);
    const keyOf = (i: number) => (i + 1).toString(16).padStart(64, "0");
    const earlier = Array.from({ length: MAX_EARLIER }, (_, i) => ({ key: keyOf(i), name: "n" }));
    const [, moved] = await run(drives, old, { record: { id: "f1", name: "Trip", earlier } });
    expect(moved!.earlier.map((e: { key: string }) => e.key)).toEqual(earlier.map((e) => e.key));
    const target = await drives.openOwn("folder/f1/m1");
    expect(
      parseEarlier((await target.readSmall("/earlier.json", 1e6)) ?? null),
      "move: file capped too",
    ).toHaveLength(MAX_EARLIER);
  });

  it("releases the new drive on success and on failure", async () => {
    for (const fail of [false, true]) {
      const drives = phone();
      const old = await oldAlbum(drives);
      const released: string[] = [];
      const base = fail ? failingPut(drives) : drives;
      const spy: DriveStore = {
        ...base,
        openOwn: (ns) => base.openOwn(ns),
        release: async (d) => {
          released.push(d.key);
          return drives.release(d);
        },
      };
      const [err] = await run(spy, old);
      expect(err === null, `move: fail=${fail}`).toBe(!fail);
      const target = await drives.openOwn("folder/f1/m1");
      expect(released, `release: fail=${fail}`).toEqual([target.key]);
    }
  });

  it("a retry after a partial failure lands on the same namespace", async () => {
    const drives = phone();
    const old = await oldAlbum(drives);
    const [err1] = await run(failingPut(drives), old);
    expect(err1).not.toBeNull();
    const [err2, moved] = await run(drives, old);
    expect(err2).toBeNull();
    expect(moved!.moves).toBe(1);
    const target = await drives.openOwn("folder/f1/m1");
    expect(parseEarlier((await target.readSmall("/earlier.json", 1e6)) ?? null)).toHaveLength(3);
  });

  it("a failed put returns an error and leaves the old drive unchanged", async () => {
    const drives = phone();
    const old = await oldAlbum(drives);
    const before = JSON.stringify(await listAll(old));
    const [err, moved] = await run(failingPut(drives), old);
    expect(err, "move: error").toMatchObject({ message: "disk full" });
    expect(moved).toBeNull();
    expect(JSON.stringify(await listAll(old)), "move: old drive untouched").toBe(before);
  });
});

const failingPut = (drives: DriveStore): DriveStore => ({
  ...drives,
  openOwn: async (ns) => {
    const d = await drives.openOwn(ns);
    return new Proxy(d, {
      get: (t, p) =>
        p === "put"
          ? async (path: string, ...rest: unknown[]) => {
              if (path === "/earlier.json") throw new Error("disk full");
              return (t.put as (...a: unknown[]) => Promise<void>)(path, ...rest);
            }
          : (t as never)[p],
    });
  },
});

async function listAll(drive: Drive) {
  const out: string[] = [];
  for await (const e of drive.list("/")) out.push(`${e.path}:${e.size}`);
  return out;
}

describe("copyOwnEntries and holdsAllPhotos", () => {
  async function twoDrives() {
    const drives = phone();
    const from = await drives.openOwn("old");
    const to = await drives.openOwn("new");
    for (const id of ["p1", "p2", "p3"]) {
      await from.put(`/photos/${id}.jpg`, Buffer.from(`photo-${id}`));
      await from.put(`/thumbs/${id}.jpg`, Buffer.from(`thumb-${id}`));
    }
    return { from, to };
  }

  it("copies photos and thumbnails except the removed ones", async () => {
    const { from, to } = await twoDrives();
    expect(await copyOwnEntries(from, to, async () => new Set(["p2"]))).toBe(2);
    const paths = (await listAll(to))
      .map((e) => e.split(":")[0]!)
      .sort((a, b) => a.localeCompare(b));
    expect(paths).toEqual(["/photos/p1.jpg", "/photos/p3.jpg", "/thumbs/p1.jpg", "/thumbs/p3.jpg"]);
  });

  /** `from`, where the photo p2 is deleted as soon as its copy starts. */
  function losingP2(from: Drive): Drive {
    return {
      ...from,
      copyTo: async (path, to, opts) => {
        if (path !== "/photos/p2.jpg") return from.copyTo(path, to, opts);
        await from.del(path);
        return "timedOut";
      },
    };
  }

  it("goes on with the others when a photo is deleted from the old drive during its copy", async () => {
    const { from, to } = await twoDrives();
    const losing = losingP2(from);
    expect(await copyOwnEntries(losing, to, async () => new Set())).toBe(2);
    const photos = (await listAll(to)).filter((entry) => entry.startsWith("/photos/"));
    expect(photos.map((entry) => entry.split(":")[0])).toEqual([
      "/photos/p1.jpg",
      "/photos/p3.jpg",
    ]);
  });

  it("is repeatable: a second run copies nothing", async () => {
    const { from, to } = await twoDrives();
    await copyOwnEntries(from, to, async () => new Set());
    expect(await copyOwnEntries(from, to, async () => new Set())).toBe(0);
  });

  it("is repeatable after the source's photo bytes were cleared", async () => {
    const { from, to } = await twoDrives();
    await copyOwnEntries(from, to, async () => new Set());
    await clearMovedPhotos(from);
    expect(await copyOwnEntries(from, to, async () => new Set())).toBe(0);
  });

  it("keeps each copied photo's metadata", async () => {
    const drives = phone();
    const from = await drives.openOwn("old");
    const to = await drives.openOwn("new");
    await from.put("/photos/p1.jpg", Buffer.from("photo-p1"), { metadata: { takenAt: 42 } });
    await copyOwnEntries(from, to, async () => new Set());
    const metadata: unknown[] = [];
    for await (const e of to.list("/photos")) metadata.push(e.metadata);
    expect(metadata).toEqual([{ takenAt: 42 }]);
  });

  it("a new photo does not make up for one that was not copied", async () => {
    const { from, to } = await twoDrives();
    await copyOwnEntries(from, to, async () => new Set(["p3"]));
    await to.put("/photos/new.jpg", Buffer.from("photo-new"));
    await to.put("/thumbs/new.jpg", Buffer.from("thumb-new"));
    expect(await holdsAllPhotos(to, { of: from, deleted: new Set() })).toBe(false);
    expect(await holdsAllPhotos(to, { of: from, deleted: new Set(["p3"]) })).toBe(true);
  });

  it("a small copy still on its way is missing too", async () => {
    const { from, to } = await twoDrives();
    await copyOwnEntries(from, to, async () => new Set());
    await to.del("/thumbs/p2.jpg");
    expect(await holdsAllPhotos(to, { of: from, deleted: new Set() })).toBe(false);
  });
});

describe("clearMovedPhotos", () => {
  async function drivePair() {
    const drives = phone();
    const from = await drives.openOwn("old");
    const to = await drives.openOwn("new");
    await from.put("/folder.json", json({ version: 1, name: "Trip" }));
    await from.put("/removed-people.json", json({ version: 1 }));
    return { from, to };
  }
  const here = (drive: Drive, path: string) => drive.download(path, { timeoutMs: 200 });

  it("clears every photo and thumbnail, and leaves the record files readable", async () => {
    const { from } = await drivePair();
    await from.put("/photos/a.jpg", Buffer.from("a"));
    await from.put("/thumbs/a.jpg", Buffer.from("t"));
    expect(await clearMovedPhotos(from)).toEqual([null, 2]);
    expect(await here(from, "/photos/a.jpg")).toBe("timedOut");
    expect(await here(from, "/thumbs/a.jpg")).toBe("timedOut");
    expect(await from.readSmall("/folder.json", 1000)).toContain("Trip");
    expect(await from.readSmall("/removed-people.json", 1000)).toContain("version");
  });

  it("with copiedTo keeps what is missing there, differs in size, or differs in sha256", async () => {
    const { from, to } = await drivePair();
    const meta = (sha256: string) => ({ metadata: { sha256 } });
    await from.put("/photos/same.jpg", Buffer.from("same"), meta("h1"));
    await from.put("/photos/missing.jpg", Buffer.from("missing"), meta("h2"));
    await from.put("/photos/size.jpg", Buffer.from("size"), meta("h3"));
    await from.put("/photos/hash.jpg", Buffer.from("hash"), meta("h4"));
    await from.put("/thumbs/same.jpg", Buffer.from("thumb"));
    await to.put("/photos/same.jpg", Buffer.from("same"), meta("h1"));
    await to.put("/photos/size.jpg", Buffer.from("size-bigger"), meta("h3"));
    await to.put("/photos/hash.jpg", Buffer.from("hash"), meta("other"));
    await to.put("/thumbs/same.jpg", Buffer.from("thumb"));
    expect(await clearMovedPhotos(from, { copiedTo: to })).toEqual([null, 2]);
    expect(await here(from, "/photos/same.jpg")).toBe("timedOut");
    expect(await here(from, "/thumbs/same.jpg")).toBe("timedOut");
    expect(await here(from, "/photos/missing.jpg")).toBe("here");
    expect(await here(from, "/photos/size.jpg")).toBe("here");
    expect(await here(from, "/photos/hash.jpg")).toBe("here");
  });

  it("returns clear-failed when a clear throws", async () => {
    const { from } = await drivePair();
    await from.put("/photos/a.jpg", Buffer.from("a"));
    const broken: Drive = {
      ...from,
      clear: async () => {
        throw new Error("disk gone");
      },
    };
    expect(await clearMovedPhotos(broken)).toEqual([
      { kind: "clear-failed", message: "disk gone" },
      null,
    ]);
  });
});

describe("moveAlbum under a new album key", () => {
  type MoveResult = Awaited<ReturnType<typeof run>>;
  interface KeyIdPair {
    key: string;
    keyId?: string;
  }

  function movedOrThrow(result: MoveResult): NonNullable<MoveResult[1]> {
    const [err, moved] = result;
    if (err) throw new Error(`move failed: ${err.kind}`);
    if (!moved) throw new Error("no move");
    return moved;
  }

  async function adminDrive(drives: DriveStore) {
    const ada = await drives.openOwn("ada");
    await ada.put("/photos/one.jpg", Buffer.from("one"), { metadata: { sha256: "x1" } });
    await ada.put("/thumbs/one.jpg", Buffer.from("t1"));
    return ada;
  }

  it("opens the new drive with the new key and names it and the keyring in /folder.json", async () => {
    const { hub, drives } = phoneWithHub();
    const old = await oldAlbum(drives);
    const oldKey = freshKey();
    const newKey = freshKey();
    const keyring = "9".repeat(64);
    const moved = movedOrThrow(await run(drives, old, { albumKey: oldKey, newKey, keyring }));
    expect(hub.writerAlbumKeys.get(moved.shareKey)).toBe(newKey.key);
    const drive = await drives.openOwn(`folder/f1/m1-${newKey.id}`, {
      albumKey: Buffer.from(newKey.key, "hex"),
    });
    expect(await read(drive, "/folder.json")).toEqual({
      version: 1,
      name: "Trip",
      keyId: newKey.id,
      keyring,
    });
  });

  it("remaining people's entries name the old key; an earlier entry that was not copied keeps its own", async () => {
    const { drives } = phoneWithHub();
    const old = await oldAlbum(drives);
    const oldKey = freshKey();
    const newKey = freshKey();
    const moved = movedOrThrow(
      await run(drives, old, {
        albumKey: oldKey,
        newKey,
        record: {
          id: "f1",
          name: "Trip",
          earlier: [{ key: "f".repeat(64), name: "Old", keyId: "1111111111111111" }],
        },
      }),
    );
    const mapped: KeyIdPair[] = moved.earlier.map((entry: KeyIdPair) => ({
      key: entry.key,
      keyId: entry.keyId,
    }));
    const actual = mapped.sort((first: KeyIdPair, second: KeyIdPair) =>
      first.key.localeCompare(second.key),
    );
    const expected: KeyIdPair[] = [
      { key: M, keyId: oldKey.id },
      { key: N, keyId: oldKey.id },
      { key: V, keyId: oldKey.id },
      { key: "f".repeat(64), keyId: "1111111111111111" },
    ];
    expected.sort((first: KeyIdPair, second: KeyIdPair) => first.key.localeCompare(second.key));
    expect(actual).toEqual(expected);
  });

  it("an earlier Admin's copy opens with the new key and its entry names it", async () => {
    const { hub, drives } = phoneWithHub();
    const old = await oldAlbum(drives);
    const ada = await adminDrive(drives);
    const oldKey = freshKey();
    const newKey = freshKey();
    const moved = movedOrThrow(
      await run(drives, old, {
        albumKey: oldKey,
        newKey,
        record: { id: "f1", name: "Trip", earlier: [{ key: ada.key, name: "Ada" }] },
        earlierAdmins: [{ drive: ada }],
      }),
    );
    const copyKey = moved.earlierAdmins?.[0];
    if (copyKey === undefined) throw new Error("no admin copy");
    expect(hub.writerAlbumKeys.get(copyKey)).toBe(newKey.key);
    const entry = moved.earlier.find(
      (earlierEntry: { key: string }) => earlierEntry.key === copyKey,
    );
    expect(entry?.keyId).toBe(newKey.id);
  });

  it("refuses an encrypted album without a fresh key and opens nothing", async () => {
    const oldKey = freshKey();
    const newKey = freshKey();
    const cases = [
      undefined,
      { id: oldKey.id, key: newKey.key },
      { id: newKey.id, key: oldKey.key },
    ];
    await Promise.all(
      cases.map(async (candidate) => {
        const { hub, drives } = phoneWithHub();
        const old = await oldAlbum(drives);
        const result = await run(drives, old, { albumKey: oldKey, newKey: candidate });
        expect(result[0]?.kind).toBe("rotate-failed");
        expect(result[1] ?? undefined).toBeUndefined();
        expect(hub.writerAlbumKeys.has(await drives.keyOf("folder/f1/m1"))).toBe(false);
      }),
    );
  });

  it("a plain album moving to a key opens the new drive with it and its entries name no key", async () => {
    const { hub, drives } = phoneWithHub();
    const old = await oldAlbum(drives);
    const newKey = freshKey();
    const moved = movedOrThrow(
      await run(drives, old, {
        newKey,
        record: { id: "f1", name: "Trip", earlier: [{ key: "f".repeat(64), name: "Old" }] },
      }),
    );
    expect(hub.writerAlbumKeys.get(moved.shareKey)).toBe(newKey.key);
    expect(moved.earlier.map((entry: KeyIdPair) => entry.keyId)).toEqual(
      moved.earlier.map(() => undefined),
    );
  });

  it("an album from before keys moves to its first key with nobody removed", async () => {
    const { hub, drives } = phoneWithHub();
    const old = await oldAlbum(drives);
    const newKey = freshKey();
    const moved = movedOrThrow(await run(drives, old, { removedKey: undefined, newKey }));
    expect(hub.writerAlbumKeys.get(moved.shareKey)).toBe(newKey.key);
    // Everyone who stays is listed, each a plain drive: no key id.
    function byKey(first: KeyIdPair, second: KeyIdPair): number {
      return first.key.localeCompare(second.key);
    }
    const listed: KeyIdPair[] = moved.earlier.map((entry: KeyIdPair) => ({
      key: entry.key,
      keyId: entry.keyId,
    }));
    const staying: KeyIdPair[] = [M, N, V].map((key) => ({ key, keyId: undefined }));
    expect(listed.sort(byKey)).toEqual(staying.sort(byKey));
    const drive = await drives.openOwn(`folder/f1/m1-${newKey.id}`, {
      albumKey: Buffer.from(newKey.key, "hex"),
    });
    expect(await read(drive, "/folder.json")).toEqual({
      version: 1,
      name: "Trip",
      keyId: newKey.id,
    });
  });

  it("a move run again under another key opens a different drive", async () => {
    const { hub, drives } = phoneWithHub();
    const old = await oldAlbum(drives);
    const oldKey = freshKey();
    const firstKey = freshKey();
    const secondKey = freshKey();
    const first = movedOrThrow(await run(drives, old, { albumKey: oldKey, newKey: firstKey }));
    const second = movedOrThrow(await run(drives, old, { albumKey: oldKey, newKey: secondKey }));
    expect(second.shareKey).not.toBe(first.shareKey);
    expect(hub.writerAlbumKeys.get(first.shareKey)).toBe(firstKey.key);
    expect(hub.writerAlbumKeys.get(second.shareKey)).toBe(secondKey.key);
  });
});

describe("moving whole files", () => {
  /** A drive that fails when a caller asks for a file as one array. */
  function withoutWholeReads(drive: Drive): Drive {
    drive.readBytes = () => Promise.reject(new Error("read a whole file into memory"));
    return drive;
  }

  it("copies an album, a follower's photos and an earlier Admin's photos without one", async () => {
    const drives = phone();
    const from = withoutWholeReads(await drives.openOwn("folder/from"));
    await from.put("/photos/a.mp4", new Uint8Array(200_000).fill(7), { metadata: { name: "a" } });
    const copies: Record<string, (to: Drive) => Promise<unknown>> = {
      album: (to) => copyAlbumEntries(from, to),
      follower: (to) => copyOwnEntries(from, to, async () => new Set()),
      earlier: (to) => copyEarlierAdmin(from, to, new Set()),
    };
    for (const [name, copy] of Object.entries(copies)) {
      const to = await drives.openOwn(`folder/${name}`);
      await copy(to);
      expect((await to.readBytes("/photos/a.mp4"))?.length).toBe(200_000);
    }
  });
});

describe("a file that cannot be copied stops the move", () => {
  /** A drive whose copies of files come back as `result`, as a read that failed or timed out. */
  async function unreadableSource(result: "missing" | "timedOut") {
    const drives = phone();
    const from = await drives.openOwn(`folder/unreadable-${result}`);
    await from.put("/photos/a.jpg", Buffer.from("photo-a"));
    await from.put("/thumbs/a.jpg", Buffer.from("thumb-a"));
    from.copyTo = () => Promise.resolve(result);
    const to = await drives.openOwn(`folder/unreadable-${result}-to`);
    return { from, to };
  }

  it("follow names the file it could not copy", async () => {
    await Promise.all(
      (["missing", "timedOut"] as const).map(async (result) => {
        const { from, to } = await unreadableSource(result);
        await expect(copyOwnEntries(from, to, async () => new Set())).rejects.toThrow(
          "cannot read /photos/a.jpg",
        );
      }),
    );
  });

  it("rotate names the file it could not copy", async () => {
    await Promise.all(
      (["missing", "timedOut"] as const).map(async (result) => {
        const { from, to } = await unreadableSource(result);
        await expect(copyAlbumEntries(from, to)).rejects.toThrow(
          "rotate: cannot read /photos/a.jpg",
        );
      }),
    );
  });
});
