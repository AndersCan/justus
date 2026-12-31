import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";
import type { Drive } from "../../src/ports/drive-store.ts";
import {
  addFakeNode,
  createFakeDriveStore,
  createFakeHub,
  setFakeNodeConnected,
  type FakeWorldOptions,
} from "../fakes/fake-world.ts";
import type { DriveScan } from "../../src/gallery-order.ts";
import { readToOf } from "../../src/keep-all/keep-files.ts";
import { addPhoto, asItIsHere, galleryDrives, listGallery } from "../../src/photos/gallery.ts";

/**
 * The drive, but `readSmall` of `paths` never answers, as when no peer serves them. Like the real
 * one, it rejects after `timeoutMs` when one is given.
 */
function silentReads(drive: Drive, paths: readonly string[]): Drive {
  const readSmall = drive.readSmall.bind(drive);
  return {
    ...drive,
    readSmall: (...args: Parameters<Drive["readSmall"]>) => {
      const [path, maxBytes, options] = args;
      if (!paths.includes(path)) return readSmall(path, maxBytes, options);
      return new Promise<never>((_, reject) => {
        if (options?.timeoutMs !== undefined) {
          setTimeout(() => reject(new Error("REQUEST_TIMEOUT")), options.timeoutMs);
        }
      });
    },
  } as unknown as Drive;
}

type LogEntry = { event: string; fields?: Record<string, unknown> };

function devices(n: number, options?: FakeWorldOptions) {
  const hub = createFakeHub(options);
  return Array.from({ length: n }, () => {
    const node = addFakeNode(hub);
    setFakeNodeConnected({ hub, node, connected: true });
    const events: LogEntry[] = [];
    return {
      hub,
      node,
      drives: createFakeDriveStore({ hub, node }),
      events,
      log: (event: string, fields?: Record<string, unknown>) => events.push({ event, fields }),
    };
  });
}

async function photoAt(drive: Drive, photo: { id: string; addedAt: number; name?: string }) {
  const { id, addedAt, name = `${id}.jpg` } = photo;
  await drive.put(`/photos/${id}.jpg`, Buffer.from(id), {
    metadata: { addedAt, name, mime: "image/jpeg" },
  });
}

const json = (value: unknown) => Buffer.from(JSON.stringify(value));
const noName = () => undefined;

function nextChange(drive: Drive, ms = 1000): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => {
      unsubscribe();
      reject(new Error(`no change event from drive ${drive.key.slice(0, 8)} within ${ms} ms`));
    }, ms);
    const unsubscribe = drive.onChange(() => {
      clearTimeout(timer);
      unsubscribe();
      resolve();
    });
  });
}

function newPhoto(id: string) {
  return {
    id,
    ext: ".jpg",
    bytes: Buffer.from(`bytes-${id}`),
    name: `${id}.jpg`,
    mime: "image/jpeg",
    sha256: "a".repeat(64),
  };
}

describe("galleryDrives", () => {
  it("lists the Admin's drive first, then this device's, then the other members'", async () => {
    const [admin, me, other] = devices(3);
    const folderDrive = await admin.drives.openOwn("folder");
    const selfDrive = await me.drives.openOwn("self");
    const otherDrive = await other.drives.openOwn("other");
    const memberDrives = new Map([[otherDrive.key, otherDrive]]);
    expect(galleryDrives({ role: "member", folderDrive, selfDrive, memberDrives })).toEqual([
      { key: folderDrive.key, drive: folderDrive },
      { key: selfDrive.key, drive: selfDrive },
      { key: otherDrive.key, drive: otherDrive },
    ]);
  });

  it("gives the Admin its own drive and the members' drives, each listed once", async () => {
    const [admin, m1, m2] = devices(3);
    const folderDrive = await admin.drives.openOwn("folder");
    const d1 = await m1.drives.openOwn("a");
    const d2 = await m2.drives.openOwn("b");
    const memberDrives = new Map([
      [d1.key, d1],
      [folderDrive.key, folderDrive],
      [d2.key, d2],
    ]);
    expect(
      galleryDrives({ role: "creator", folderDrive, selfDrive: folderDrive, memberDrives }),
    ).toEqual([
      { key: folderDrive.key, drive: folderDrive },
      { key: d1.key, drive: d1 },
      { key: d2.key, drive: d2 },
    ]);
  });

  it("gives a reader the Admin's drive and the members' drives, not its own", async () => {
    const [admin, reader, m1] = devices(3);
    const folderDrive = await admin.drives.openOwn("folder");
    const selfDrive = await reader.drives.openOwn("self");
    const d1 = await m1.drives.openOwn("a");
    expect(
      galleryDrives({
        role: "reader",
        folderDrive,
        selfDrive,
        memberDrives: new Map([[d1.key, d1]]),
      }),
    ).toEqual([
      { key: folderDrive.key, drive: folderDrive },
      { key: d1.key, drive: d1 },
    ]);
  });
});

describe("listGallery", () => {
  it("shows every drive's photos newest first with the member names", async () => {
    const [a, b, c] = devices(3);
    const da = await a.drives.openOwn("a");
    const db = await b.drives.openOwn("b");
    const dc = await c.drives.openOwn("c");
    await photoAt(da, { id: "p1", addedAt: 1000 });
    await photoAt(db, { id: "p2", addedAt: 3000 });
    await photoAt(dc, { id: "p3", addedAt: 2000 });
    await db.put("/device.json", json({ name: "Bo" }));
    const sources = [da, db, dc].map((drive) => ({ key: drive.key, drive }));
    const { photos } = await listGallery(sources, {
      removedFrom: da,
      memberName: (k) => (k === da.key ? "Ann" : undefined),
      log: a.log,
    });
    expect(photos.map((p) => [p.id, p.memberName])).toEqual([
      ["p2", "Bo"],
      ["p3", "Unknown device"],
      ["p1", "Ann"],
    ]);
  });

  it("hides a photo the album's removed record lists", async () => {
    const [a, b] = devices(2);
    const da = await a.drives.openOwn("a");
    const db = await b.drives.openOwn("b");
    await photoAt(da, { id: "keep", addedAt: 1000 });
    await photoAt(db, { id: "gone", addedAt: 2000 });
    await da.put(
      "/removed.json",
      json({ version: 1, removed: { [`${db.key}:gone`]: { memberKey: db.key, removedAt: 5 } } }),
    );
    const sources = [da, db].map((drive) => ({ key: drive.key, drive }));
    const { photos } = await listGallery(sources, {
      removedFrom: da,
      memberName: () => "X",
      log: a.log,
    });
    expect(photos.map((p) => p.id)).toEqual(["keep"]);
  });

  it("skips a drive it cannot list and logs drive.scan", async () => {
    let bad = "";
    const [a, b] = devices(2, { unreachable: (k) => k === bad });
    const da = await a.drives.openOwn("a");
    const db = await b.drives.openOwn("b");
    bad = db.key;
    await photoAt(da, { id: "p1", addedAt: 1000 });
    await photoAt(db, { id: "p2", addedAt: 2000 });
    const sources = [da, db].map((drive) => ({ key: drive.key, drive }));
    const { photos } = await listGallery(sources, {
      removedFrom: da,
      memberName: () => "X",
      log: a.log,
    });
    expect({ ids: photos.map((p) => p.id), events: a.events }).toEqual({
      ids: ["p1"],
      events: [
        {
          event: "error",
          fields: { where: "drive.scan", drive: db.key.slice(0, 8), err: "fake drive unreachable" },
        },
      ],
    });
  });

  it("skips a drive whose list never answers, logs drive.scan, and is incomplete", async () => {
    vi.useFakeTimers();
    try {
      const [a, b] = devices(2);
      const da = await a.drives.openOwn("a");
      const db = await b.drives.openOwn("b");
      await photoAt(da, { id: "p1", addedAt: 1000 });
      await photoAt(db, { id: "p2", addedAt: 2000 });
      const stuck = {
        ...db,
        list: () => ({
          [Symbol.asyncIterator]: () => ({ next: () => new Promise<never>(() => {}) }),
        }),
      } as unknown as Drive;
      const sources = [da, db].map((drive) => ({
        key: drive.key,
        drive: drive === db ? stuck : drive,
      }));
      const pending = listGallery(sources, { removedFrom: da, memberName: () => "X", log: a.log });
      await vi.advanceTimersByTimeAsync(3_000);
      const { photos, complete } = await pending;
      expect({ ids: photos.map((p) => p.id), complete, events: a.events }).toEqual({
        ids: ["p1"],
        complete: false,
        events: [
          {
            event: "error",
            fields: { where: "drive.scan", drive: db.key.slice(0, 8), err: "list timed out" },
          },
        ],
      });
    } finally {
      vi.useRealTimers();
    }
  });

  /** A list that brings a photo every 2 s, as from a slow disk. */
  function slowDrive(drive: Drive, options: { photos: number }): Drive {
    return {
      ...drive,
      async *list(dir, listOptions) {
        for await (const entry of drive.list(dir, listOptions)) {
          for (let n = 0; n < options.photos; n++) {
            await new Promise<void>((resolve) => setTimeout(resolve, 2_000));
            yield { ...entry, path: `/photos/p${n}.jpg` };
          }
        }
      },
    };
  }

  describe("a list that comes late", () => {
    beforeEach(() => void vi.useFakeTimers());
    afterEach(() => void vi.useRealTimers());

    interface SlowAlbumOptions {
      asItIs: true;
    }

    async function slowAlbum(options?: SlowAlbumOptions) {
      const [a] = devices(1);
      const da = await a.drives.openOwn("a");
      await photoAt(da, { id: "p", addedAt: 1000 });
      const lastEntries = new Map<string, DriveScan["entries"]>();
      const onLate = vi.fn();
      /** Lists `photos` photos, one every 2 s, and answers with what is shown after 3 s. */
      async function shown(photos: number) {
        const slow = slowDrive(da, { photos });
        const sources = [{ key: da.key, drive: options?.asItIs ? asItIsHere(slow) : slow }];
        const listOptions = {
          removedFrom: da,
          memberName: () => "X",
          log: a.log,
          lastEntries,
          onLate,
        };
        const pending = listGallery(sources, listOptions);
        await vi.advanceTimersByTimeAsync(3_000);
        const { photos: listed, complete, unread } = await pending;
        return { count: listed.length, complete, unread: unread.length };
      }
      return { shown, onLate, drive: da };
    }

    it("is shown the next time, as a whole one, and told of once", async () => {
      const { shown, onLate } = await slowAlbum();
      expect(await shown(10)).toEqual({ count: 0, complete: false, unread: 1 });
      expect(onLate).not.toHaveBeenCalled();
      await vi.advanceTimersByTimeAsync(17_000);
      expect(onLate).toHaveBeenCalledTimes(1);
      // The same photos again: whoever lists when told would never end.
      expect(await shown(10)).toEqual({ count: 10, complete: true, unread: 0 });
      await vi.advanceTimersByTimeAsync(17_000);
      expect(onLate).toHaveBeenCalledTimes(1);
    });

    it("is no whole one any more once the drive has a newer photo", async () => {
      const { shown, drive } = await slowAlbum();
      await shown(10);
      await vi.advanceTimersByTimeAsync(17_000);
      await photoAt(drive, { id: "q", addedAt: 2000 });
      expect(await shown(10)).toEqual({ count: 10, complete: false, unread: 1 });
    });

    it("is no whole one when a photo came while it was read", async () => {
      const { shown, drive } = await slowAlbum();
      await shown(10);
      await photoAt(drive, { id: "q", addedAt: 2000 });
      await vi.advanceTimersByTimeAsync(17_000);
      expect(await shown(10)).toEqual({ count: 10, complete: false, unread: 1 });
    });

    it("is told of when it has the same photos, but the one shown was outdated", async () => {
      const { shown, onLate, drive } = await slowAlbum();
      await shown(10);
      await vi.advanceTimersByTimeAsync(17_000);
      await drive.put("/device.json", Buffer.from("{}"));
      expect(await shown(10)).toEqual({ count: 10, complete: false, unread: 1 });
      await vi.advanceTimersByTimeAsync(17_000);
      expect(onLate).toHaveBeenCalledTimes(2);
      expect(await shown(10)).toEqual({ count: 10, complete: true, unread: 0 });
      await vi.advanceTimersByTimeAsync(17_000);
      expect(onLate).toHaveBeenCalledTimes(2);
    });

    it("of a drive as it is here never counts as whole, as it can be of an older version", async () => {
      const { shown } = await slowAlbum({ asItIs: true });
      await shown(10);
      await vi.advanceTimersByTimeAsync(17_000);
      expect(await shown(10)).toEqual({ count: 10, complete: false, unread: 1 });
    });

    it("is not dropped for one that was begun before it and also came late", async () => {
      const { shown, onLate } = await slowAlbum();
      await shown(10);
      // A photo was added while the first list still ran.
      await shown(11);
      await vi.advanceTimersByTimeAsync(20_000);
      expect(onLate).toHaveBeenCalledTimes(2);
      expect(await shown(11)).toEqual({ count: 11, complete: true, unread: 0 });
    });

    it("does not replace one that was begun after it", async () => {
      const { shown, onLate } = await slowAlbum();
      await shown(10);
      await shown(3);
      await vi.advanceTimersByTimeAsync(20_000);
      expect(onLate).toHaveBeenCalledTimes(2);
      expect((await shown(3)).count).toBe(3);
    });
  });

  it("keeps the whole list when an older part of it is read later", async () => {
    const [a, b] = devices(2);
    const da = await a.drives.openOwn("a");
    const db = await b.drives.openOwn("b");
    await photoAt(db, { id: "p1", addedAt: 1000 });
    const lastEntries = new Map<string, DriveScan["entries"]>();
    const lastPart = new Map<string, DriveScan["entries"]>();
    const part = Promise.withResolvers<void>();
    const filling: Drive = {
      ...db,
      async *list(_dir, options) {
        if (!options?.older) throw new Error("BLOCK_NOT_AVAILABLE");
        await part.promise;
      },
    };
    async function shown(drive: Drive) {
      const options = { removedFrom: da, memberName: () => "X", log: a.log, lastEntries, lastPart };
      const { photos } = await listGallery([{ key: db.key, drive }], options);
      return photos.map(({ id }) => id);
    }

    const early = shown(filling);
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(await shown(db)).toEqual(["p1"]);
    part.resolve();
    expect(await early).toEqual(["p1"]);
    expect(lastPart.size).toBe(0);
  });

  it("shows more of a drive while the rest of its list comes, and keeps that when a look takes too long", async () => {
    const [a, b] = devices(2);
    const da = await a.drives.openOwn("a");
    const db = await b.drives.openOwn("b");
    const lastEntries = new Map<string, DriveScan["entries"]>();
    const lastPart = new Map<string, DriveScan["entries"]>();
    let older: "here" | "never comes" = "here";
    const filling: Drive = {
      ...db,
      async *list(dir, options) {
        if (!options?.older) throw new Error("BLOCK_NOT_AVAILABLE");
        if (older === "never comes") await new Promise<never>(() => {});
        yield* db.list(dir);
      },
    };
    async function shown(drive: Drive) {
      const sources = [
        { key: da.key, drive: da },
        { key: db.key, drive },
      ];
      const options = { removedFrom: da, memberName: () => "X", log: a.log, lastEntries, lastPart };
      const { photos, unread } = await listGallery(sources, options);
      return { ids: photos.map(({ id }) => id).toSorted(), unread: unread.length };
    }

    await photoAt(db, { id: "p1", addedAt: 1000 });
    expect(await shown(db)).toEqual({ ids: ["p1"], unread: 0 });
    await photoAt(db, { id: "p2", addedAt: 2000 });
    expect(await shown(filling)).toEqual({ ids: ["p1", "p2"], unread: 1 });
    vi.useFakeTimers();
    try {
      older = "never comes";
      const pending = shown(filling);
      await vi.advanceTimersByTimeAsync(3000);
      expect(await pending).toEqual({ ids: ["p1", "p2"], unread: 1 });
    } finally {
      vi.useRealTimers();
    }
    await photoAt(db, { id: "p3", addedAt: 3000 });
    expect(await shown(db)).toEqual({ ids: ["p1", "p2", "p3"], unread: 0 });
    expect(lastPart.size).toBe(0);
  });

  for (const how of ["fails", "never answers"] as const) {
    it(`shows a drive as last read when its list ${how}, names it unread, and still hides deletes`, async () => {
      const [a, b] = devices(2);
      const da = await a.drives.openOwn("a");
      const db = await b.drives.openOwn("b");
      await photoAt(db, { id: "p1", addedAt: 1000 });
      await photoAt(db, { id: "p2", addedAt: 2000 });
      const lastEntries = new Map<string, DriveScan["entries"]>();
      const read = (drive: Drive) =>
        listGallery(
          [
            { key: da.key, drive: da },
            { key: db.key, drive },
          ],
          { removedFrom: da, memberName: () => "X", log: a.log, lastEntries },
        );
      const whole = await read(db);
      await photoAt(db, { id: "p3", addedAt: 3000 });
      await da.put(
        "/removed.json",
        json({ version: 1, removed: { [`${db.key}:p1`]: { memberKey: db.key, removedAt: 5 } } }),
      );
      const broken = {
        ...db,
        list: () => ({
          [Symbol.asyncIterator]: () => ({
            next: () =>
              how === "fails"
                ? Promise.reject(new Error("BLOCK_NOT_AVAILABLE"))
                : new Promise<never>(() => {}),
          }),
        }),
      } as unknown as Drive;

      vi.useFakeTimers();
      try {
        const pending = read(broken);
        await vi.advanceTimersByTimeAsync(3000);
        const kept = await pending;
        expect({
          whole: [whole.photos.map((p) => p.id), whole.unread],
          kept: [kept.photos.map((p) => p.id), kept.unread, kept.complete],
        }).toEqual({
          whole: [["p2", "p1"], []],
          kept: [["p2"], [{ key: db.key, drive: broken }], false],
        });
      } finally {
        vi.useRealTimers();
      }
    });
  }

  it("shows the photos when the removed record never answers, and is incomplete", async () => {
    vi.useFakeTimers();
    try {
      const [a, b] = devices(2);
      const da = await a.drives.openOwn("a");
      const db = await b.drives.openOwn("b");
      await photoAt(da, { id: "p1", addedAt: 1000 });
      await photoAt(db, { id: "p2", addedAt: 2000 });
      const sources = [da, db].map((drive) => ({ key: drive.key, drive }));
      const pending = listGallery(sources, {
        removedFrom: silentReads(da, ["/removed.json"]),
        memberName: () => "X",
        log: a.log,
      });
      await vi.advanceTimersByTimeAsync(3_000);
      const { photos, complete } = await pending;
      expect({ ids: photos.map((p) => p.id), complete }).toEqual({
        ids: ["p2", "p1"],
        complete: false,
      });
    } finally {
      vi.useRealTimers();
    }
  });

  it("keeps a delete hidden when the removed record was read once and then never answers", async () => {
    vi.useFakeTimers();
    try {
      const [a, b] = devices(2);
      const da = await a.drives.openOwn("a");
      const db = await b.drives.openOwn("b");
      await photoAt(db, { id: "p1", addedAt: 1000 });
      await photoAt(db, { id: "p2", addedAt: 2000 });
      await da.put(
        "/removed.json",
        json({ version: 1, removed: { [`${db.key}:p1`]: { memberKey: db.key, removedAt: 5 } } }),
      );
      const lastRemoved = new Map<string, string>();
      const sources = [da, db].map((drive) => ({ key: drive.key, drive }));
      const whole = await listGallery(sources, {
        removedFrom: da,
        memberName: () => "X",
        log: a.log,
        lastRemoved,
      });
      const pending = listGallery(sources, {
        removedFrom: silentReads(da, ["/removed.json"]),
        memberName: () => "X",
        log: a.log,
        lastRemoved,
      });
      await vi.advanceTimersByTimeAsync(6_000);
      const kept = await pending;
      expect({
        whole: whole.photos.map((p) => p.id),
        kept: [kept.photos.map((p) => p.id), kept.complete],
      }).toEqual({ whole: ["p2"], kept: [["p2"], false] });
    } finally {
      vi.useRealTimers();
    }
  });

  it("names two silent drives after one wait, not two, and reads them Unknown device", async () => {
    vi.useFakeTimers();
    try {
      const [a, b, c] = devices(3);
      const da = await a.drives.openOwn("a");
      const db = await b.drives.openOwn("b");
      const dc = await c.drives.openOwn("c");
      await photoAt(db, { id: "p2", addedAt: 3000 });
      await photoAt(dc, { id: "p3", addedAt: 2000 });
      const sources = [da, db, dc].map((drive) => ({
        key: drive.key,
        drive: drive === da ? drive : silentReads(drive, ["/device.json"]),
      }));
      let done = false;
      const pending = listGallery(sources, {
        removedFrom: da,
        memberName: () => undefined,
        log: a.log,
      }).then((gallery) => {
        done = true;
        return gallery;
      });
      await vi.advanceTimersByTimeAsync(3_000);
      const finishedAfter3s = done;
      const { photos } = await pending;
      expect({
        finishedAfter3s,
        names: photos.map((p) => [p.id, p.memberName]),
      }).toEqual({
        finishedAfter3s: true,
        names: [
          ["p2", "Unknown device"],
          ["p3", "Unknown device"],
        ],
      });
    } finally {
      vi.useRealTimers();
    }
  });

  it("bounds stuck drives together, not one after another", async () => {
    vi.useFakeTimers();
    try {
      const [a, b, c] = devices(3);
      const da = await a.drives.openOwn("a");
      const db = await b.drives.openOwn("b");
      const dc = await c.drives.openOwn("c");
      await photoAt(da, { id: "p1", addedAt: 1000 });
      const stuck = (d: Drive) =>
        ({
          ...d,
          list: () => ({
            [Symbol.asyncIterator]: () => ({ next: () => new Promise<never>(() => {}) }),
          }),
        }) as unknown as Drive;
      const sources = [
        { key: db.key, drive: stuck(db) },
        { key: dc.key, drive: stuck(dc) },
        { key: da.key, drive: da },
      ];
      let done = false;
      const pending = listGallery(sources, { removedFrom: da, memberName: () => "X", log: a.log });
      void pending.then(() => (done = true));
      await vi.advanceTimersByTimeAsync(3_000);
      expect(done).toBe(true);
      expect((await pending).photos.map((p) => p.id)).toEqual(["p1"]);
    } finally {
      vi.useRealTimers();
    }
  });

  it("of an empty album is empty", async () => {
    const [a] = devices(1);
    const da = await a.drives.openOwn("a");
    expect(
      await listGallery([{ key: da.key, drive: da }], {
        removedFrom: da,
        memberName: noName,
        log: a.log,
      }),
    ).toEqual({ photos: [], removed: {}, unread: [], complete: true });
  });

  it("is complete when the removed list is missing, and returns its tombstones", async () => {
    const [a, b] = devices(2);
    const da = await a.drives.openOwn("a");
    const db = await b.drives.openOwn("b");
    await photoAt(db, { id: "gone", addedAt: 2000 });
    const tombstone = { memberKey: db.key, removedAt: 5 };
    const read = () =>
      listGallery(
        [da, db].map((drive) => ({ key: drive.key, drive })),
        {
          removedFrom: da,
          memberName: () => "X",
          log: a.log,
        },
      );
    const before = await read();
    await da.put("/removed.json", json({ version: 1, removed: { [`${db.key}:gone`]: tombstone } }));
    const after = await read();
    expect({
      before: [before.complete, before.removed],
      after: [after.complete, after.removed],
    }).toEqual({
      before: [true, {}],
      after: [true, { [`${db.key}:gone`]: tombstone }],
    });
  });

  it("is incomplete when a drive scan fails", async () => {
    let bad = "";
    const [a, b] = devices(2, { unreachable: (k) => k === bad });
    const da = await a.drives.openOwn("a");
    const db = await b.drives.openOwn("b");
    bad = db.key;
    const { complete } = await listGallery(
      [da, db].map((drive) => ({ key: drive.key, drive })),
      {
        removedFrom: da,
        memberName: () => "X",
        log: a.log,
      },
    );
    expect(complete).toBe(false);
  });

  it("is incomplete when the removed list cannot be read, and logs drive.read", async () => {
    const [a] = devices(1);
    const da = await a.drives.openOwn("a");
    const broken = Object.create(da) as typeof da;
    broken.readSmall = async () => {
      throw new Error("boom");
    };
    const { complete } = await listGallery([{ key: da.key, drive: da }], {
      removedFrom: broken,
      memberName: () => "X",
      log: a.log,
    });
    expect({ complete, events: a.events.map((e) => e.fields?.where) }).toEqual({
      complete: false,
      events: ["drive.read"],
    });
  });
});

describe("addPhoto", () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(1_700_000_000_000);
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("writes the photo with its metadata and gives the entry the gallery will show", async () => {
    const [ann] = devices(1);
    const drive = await ann.drives.openOwn("folder/a");
    const [writeErr, added] = await addPhoto(drive, newPhoto("p1"));
    const { photos: listed } = await listGallery([{ key: drive.key, drive }], {
      removedFrom: drive,
      memberName: () => "Ann",
      log: ann.log,
    });
    expect({ writeErr, listed, bytes: await drive.readBytes("/photos/p1.jpg") }).toEqual({
      writeErr: null,
      listed: [{ ...added, driveVersion: drive.version(), memberName: "Ann" }],
      bytes: new Uint8Array(Buffer.from("bytes-p1")),
    });
  });

  it("keeps the stamp the caller gives", async () => {
    const [ann] = devices(1);
    const drive = await ann.drives.openOwn("folder/a");
    const [, added] = await addPhoto(drive, { ...newPhoto("p1"), addedAt: 42 });
    expect(added?.addedAt).toBe(42);
  });

  it("writes the thumbnail before the photo", async () => {
    const [ann] = devices(1);
    const drive = await ann.drives.openOwn("folder/a");
    const paths: string[] = [];
    const spy: Drive = {
      ...drive,
      put: async (path, bytes, opts) => {
        paths.push(path);
        return drive.put(path, bytes, opts);
      },
    };
    const [, added] = await addPhoto(spy, { ...newPhoto("p1"), thumb: Buffer.from("t") });
    expect({ paths, hasThumb: added?.hasThumb }).toEqual({
      paths: ["/thumbs/p1.jpg", "/photos/p1.jpg"],
      hasThumb: true,
    });
  });

  it("gives write-failed on a drive this device cannot write", async () => {
    const [admin, member] = devices(2);
    const folder = await admin.drives.openOwn("folder/a");
    const [openErr, copy] = await member.drives.open(folder.key, { timeoutMs: 50 });
    expect(openErr).toBeNull();
    expect(await addPhoto(copy!, newPhoto("p1"))).toEqual([
      { kind: "write-failed", message: "Drive is not writable" },
      null,
    ]);
  });

  it("a photo the Admin adds shows in a member's gallery once the member's copy reports a change", async () => {
    const [admin, member] = devices(2);
    const folder = await admin.drives.openOwn("folder/a");
    const selfDrive = await member.drives.openOwn(`member/${folder.key}`);
    const [, memberCopy] = await member.drives.open(folder.key, { timeoutMs: 50 });
    const changed = nextChange(memberCopy!);
    const [, added] = await addPhoto(folder, newPhoto("p1"));
    await changed;
    const { photos: gallery } = await listGallery(
      galleryDrives({
        role: "member",
        folderDrive: memberCopy!,
        selfDrive,
        memberDrives: new Map(),
      }),
      { removedFrom: memberCopy!, memberName: () => "Admin", log: member.log },
    );
    expect(gallery).toEqual([{ ...added, driveVersion: folder.version(), memberName: "Admin" }]);
  });

  it("a photo a member adds shows in the Admin's gallery", async () => {
    const [admin, member] = devices(2);
    const folder = await admin.drives.openOwn("folder/a");
    const selfDrive = await member.drives.openOwn(`member/${folder.key}`);
    const [, memberCopy] = await admin.drives.open(selfDrive.key, { timeoutMs: 50 });
    const changed = nextChange(memberCopy!);
    const [, added] = await addPhoto(selfDrive, newPhoto("p2"));
    await changed;
    const { photos: gallery } = await listGallery(
      galleryDrives({
        role: "creator",
        folderDrive: folder,
        selfDrive: folder,
        memberDrives: new Map([[selfDrive.key, memberCopy!]]),
      }),
      { removedFrom: folder, memberName: () => "Bo", log: admin.log },
    );
    expect(gallery).toEqual([{ ...added, driveVersion: selfDrive.version(), memberName: "Bo" }]);
  });

  it("a member who was offline sees the photo once it reconnects", async () => {
    const [admin, member] = devices(2);
    const folder = await admin.drives.openOwn("folder/a");
    const selfDrive = await member.drives.openOwn(`member/${folder.key}`);
    const [, memberCopy] = await member.drives.open(folder.key, { timeoutMs: 50 });
    setFakeNodeConnected({ hub: member.hub, node: member.node, connected: false });
    const [, added] = await addPhoto(folder, newPhoto("p1"));
    const read = () =>
      listGallery(
        galleryDrives({
          role: "member",
          folderDrive: memberCopy!,
          selfDrive,
          memberDrives: new Map(),
        }),
        { removedFrom: memberCopy!, memberName: () => "Admin", log: member.log },
      );
    const before = await read();
    const changed = nextChange(memberCopy!);
    setFakeNodeConnected({ hub: member.hub, node: member.node, connected: true });
    await changed;
    expect({ before: before.photos, after: (await read()).photos }).toEqual({
      before: [],
      after: [{ ...added, driveVersion: folder.version(), memberName: "Admin" }],
    });
  });

  it("a photo added during a slow listing is not in the count that is made from it", async () => {
    const [ann] = devices(1);
    const drive = await ann.drives.openOwn("folder/a");
    await addPhoto(drive, newPhoto("p1"));
    const listedTo = drive.version();
    const slow: Drive = {
      ...drive,
      async *list(dir) {
        for await (const entry of drive.list(dir)) {
          yield entry;
          await addPhoto(drive, newPhoto("p2"));
        }
      },
    };
    const options = { removedFrom: drive, memberName: () => "Ann", log: ann.log };
    async function countedTo(source: Drive): Promise<number> {
      const { photos } = await listGallery([{ key: drive.key, drive: source }], options);
      return readToOf(photos, { drive: drive.key }).length;
    }
    const whileSlow = await countedTo(slow);
    expect({ whileSlow, after: await countedTo(drive) }).toEqual({
      whileSlow: listedTo,
      after: await drive.writtenAt("/photos/p2.jpg"),
    });
    expect(listedTo).toBeLessThan(drive.version());
  });
});
