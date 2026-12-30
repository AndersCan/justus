/**
 * A phone that learns of many new photos at once may lack the part of a drive's
 * file index that names them (#1020): it keeps what it showed, fetches the
 * index and says so once.
 */
import { describe, it, expect } from "vite-plus/test";
import type { Drive } from "../src/ports/drive-store.ts";
import { createPhotoStore, type PhotoStoreDeps } from "../src/photo-store.ts";
import {
  addFakeNode,
  albumKeyFor,
  createFakeHub,
  setFakeNodeConnected,
} from "./fakes/fake-world.ts";
import { FakeLoopbackServer, fakeStoreDeps, joinThroughAsk } from "./fakes/fake-store-deps.ts";

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

async function until(done: () => boolean | Promise<boolean>, ms = 5_000): Promise<void> {
  for (let waited = 0; waited < ms && !(await done()); waited += 20) await sleep(20);
}

/** Longer than the 400 ms a drive change waits before it tells the screen. */
const settle = () => sleep(700);

type Pushed = Parameters<PhotoStoreDeps["onChanged"]>[0];
type Log = { event: string; fields: Record<string, unknown> };
type Answer = Awaited<ReturnType<Drive["fetchIndex"]>>;

function phone(hub: ReturnType<typeof createFakeHub>, deviceName: string) {
  const node = addFakeNode(hub);
  setFakeNodeConnected({ hub, node, connected: true });
  const pushes: Pushed[] = [];
  const logs: Log[] = [];
  const deps = fakeStoreDeps({
    hub,
    node,
    deviceName,
    server: new FakeLoopbackServer(),
    onChanged: (c) => pushes.push(c),
  });
  deps.log = (e: Log) => logs.push(e);
  return { deps, node, pushes, logs, store: createPhotoStore(deps) };
}

/**
 * Ben is a member of Ada's album and has listed her one photo. From `cutIndex`
 * on, his copy of her drive cannot be listed until `fetchIndex` answers
 * "fetched" (or for ever with `heals: false`).
 */
async function benSawOnePhoto() {
  const hub = createFakeHub();
  const ada = phone(hub, "Ada");
  const ben = phone(hub, "Ben");
  await ada.store.ready();
  await ben.store.ready();
  const created = await ada.store.createFolder("Trip");
  const { id: albumAtAda, shareKey } = created[1]!.folder;
  await joinThroughAsk(ada.store, albumAtAda, ben.store, shareKey);
  const albumAtBen = (await ben.store.folders()).folders[0].id;
  await ben.store.setActive(albumAtBen);
  await ada.store.addBytes("one.jpg", new Uint8Array([1]), albumAtAda);
  await until(async () => (await ben.store.list()).length === 1);

  const [, adaDrive] = await ben.deps.drives.open(shareKey, {
    timeoutMs: 1_000,
    albumKey: albumKeyFor(ben.deps, { driveKey: shareKey }),
  });
  if (!adaDrive) throw new Error("no copy of Ada's drive");
  const list = adaDrive.list.bind(adaDrive);
  const index = {
    cut: false,
    heals: true,
    calls: [] as { timeoutMs: number }[],
    /** Tells the last fetch that a part came. */
    onMore: (): boolean => true,
    /** What each fetch answers; a test replaces it to hold or fail one. */
    answer: async (): Promise<Answer> => "fetched",
    /** Runs inside a cut list before it throws. */
    beforeThrow: async () => {},
  };
  adaDrive.list = (dir: string, opts?: { wait?: boolean }) => {
    if (!index.cut) return list(dir, opts);
    return (async function* () {
      await index.beforeThrow();
      throw new Error("BLOCK_NOT_AVAILABLE");
    })();
  };
  adaDrive.fetchIndex = async (opts: Parameters<Drive["fetchIndex"]>[0]) => {
    index.calls.push({ timeoutMs: opts.timeoutMs });
    index.onMore = opts.onMore ?? (() => true);
    const got = await index.answer();
    if (got === "fetched" && index.heals) index.cut = false;
    return got;
  };
  const names = async () => (await ben.store.list()).map((p) => p.name).sort();
  /** Ada adds a photo while Ben's index is cut; returns once Ben's watcher has told the screen. */
  async function adaAddsUnseen(name: string) {
    index.cut = true;
    await ada.store.addBytes(name, new Uint8Array([name.length, 2, 3]), albumAtAda);
    await settle();
    ben.pushes.length = 0;
  }
  const adds = () => ben.pushes.filter((c) => c.cause === "add");
  return {
    hub,
    ada,
    ben,
    albumAtAda,
    albumAtBen,
    adaKey: shareKey,
    adaDrive,
    index,
    names,
    adaAddsUnseen,
    adds,
  };
}

describe("a drive whose file index is not all on this phone", () => {
  it("keeps the photos it showed, fetches the index, tells the screen once, then shows all", async () => {
    const t = await benSawOnePhoto();
    await t.adaAddsUnseen("two.jpg");

    const first = await t.names();
    await until(() => t.adds().length > 0);
    await settle();

    expect({ first, pushes: t.adds(), after: await t.names(), calls: t.index.calls }).toEqual({
      first: ["one.jpg"],
      pushes: [{ cause: "add", folderId: t.albumAtBen, memberKey: t.adaKey }],
      after: ["one.jpg", "two.jpg"],
      calls: [{ timeoutMs: 30_000 }],
    });
  });

  it("fetches and tells once for a length, also when the list keeps failing, and again once the drive is longer", async () => {
    const t = await benSawOnePhoto();
    t.index.heals = false;
    await t.adaAddsUnseen("two.jpg");
    let finish = (_: Answer) => {};
    t.index.answer = () => new Promise<Answer>((resolve) => (finish = resolve));

    const during = [...(await Promise.all([t.names(), t.names()])), await t.names()];
    const callsWhileRunning = t.index.calls.length;
    finish("fetched");
    await until(() => t.adds().length > 0);
    const shown = [await t.names(), await t.names()];
    await settle();
    const sameLength = { calls: t.index.calls.length, pushes: t.adds().length };

    t.index.answer = async () => "fetched";
    await t.adaAddsUnseen("three.jpg");
    await t.names();
    await until(() => t.adds().length > 0);

    expect({ during, callsWhileRunning, shown, sameLength, calls: t.index.calls.length }).toEqual({
      during: [["one.jpg"], ["one.jpg"], ["one.jpg"]],
      callsWhileRunning: 1,
      shown: [["one.jpg"], ["one.jpg"]],
      sameLength: { calls: 1, pushes: 1 },
      calls: 2,
    });
  });

  it("tells nothing when the fetch times out, and asks again on a later list", async () => {
    const t = await benSawOnePhoto();
    await t.adaAddsUnseen("two.jpg");
    t.index.answer = async () => "timedOut";

    await t.names();
    await settle();
    const pushes = t.adds().length;
    await t.names();
    await settle();

    expect({ pushes, calls: t.index.calls.length }).toEqual({ pushes: 0, calls: 2 });
  });

  it("tells the screen while more comes, less and less often, and at the end of a fetch that got only a part", async () => {
    const t = await benSawOnePhoto();
    await t.adaAddsUnseen("two.jpg");
    let finish = (_: Answer) => {};
    t.index.answer = () => new Promise<Answer>((resolve) => (finish = resolve));
    await t.names();
    await until(() => t.index.calls.length === 1);

    t.index.onMore();
    const early = t.adds().length;
    await sleep(4_100);
    const silent = t.adds().length;
    t.index.onMore();
    t.index.onMore();
    const later = t.adds().length;
    await sleep(4_100);
    t.index.onMore();
    const soonAgain = t.adds().length;
    await sleep(2_000);
    t.index.onMore();
    const again = t.adds().length;
    finish("timedOut");
    await until(() => t.adds().length > 2);
    // The page lists again, and that goes on fetching.
    await t.names();
    await until(() => t.index.calls.length > 1);

    expect({ early, silent, later, soonAgain, again }).toEqual({
      early: 0,
      silent: 0,
      later: 1,
      soonAgain: 1,
      again: 2,
    });
    expect({ end: t.adds().length, calls: t.index.calls.length }).toEqual({ end: 3, calls: 2 });
  }, 30_000);

  it("goes on after a fetch whose only part was told already", async () => {
    const t = await benSawOnePhoto();
    await t.adaAddsUnseen("two.jpg");
    let finish = (_: Answer) => {};
    t.index.answer = () => new Promise<Answer>((resolve) => (finish = resolve));
    await t.names();
    await until(() => t.index.calls.length === 1);
    await sleep(4_100);
    t.index.onMore();
    expect(t.adds().length).toBe(1);

    finish("timedOut");
    await until(() => t.adds().length > 1);
    expect(t.adds().length).toBe(2);
  }, 30_000);

  it("ends the fetch once the person is blocked", async () => {
    const t = await benSawOnePhoto();
    await t.adaAddsUnseen("two.jpg");
    t.index.answer = () => new Promise<Answer>(() => {});
    await t.names();
    await until(() => t.index.calls.length === 1);
    const adaId = t.ada.store.identity();
    t.ben.deps.isBlocked = (identity) => identity === adaId;
    t.ben.store.blocksChanged();
    await sleep(1_100);

    expect(t.index.onMore()).toBe(false);
    expect(t.adds()).toEqual([]);
  });

  it("tells the screen once when the index came by itself after the list failed, while another drive was still being listed", async () => {
    const t = await benSawOnePhoto();
    await t.adaAddsUnseen("two.jpg");
    t.index.answer = async () => {
      t.index.cut = false;
      return "nothing";
    };

    const first = await t.names();
    await until(() => t.adds().length > 0);
    await settle();

    expect({ first, pushes: t.adds(), after: await t.names() }).toEqual({
      first: ["one.jpg"],
      pushes: [{ cause: "add", folderId: t.albumAtBen, memberKey: t.adaKey }],
      after: ["one.jpg", "two.jpg"],
    });
  });

  it("tells the screen once for a length when the index is all here and the list keeps failing", async () => {
    const t = await benSawOnePhoto();
    await t.adaAddsUnseen("two.jpg");
    t.index.answer = async () => "nothing";

    await t.names();
    await until(() => t.adds().length > 0);
    await t.names();
    await settle();

    expect({ pushes: t.adds().length, calls: t.index.calls.length }).toEqual({
      pushes: 1,
      calls: 1,
    });
  });

  it("logs a fetch that fails, tells nothing, and asks again on a later list", async () => {
    const t = await benSawOnePhoto();
    await t.adaAddsUnseen("two.jpg");
    t.index.answer = async () => {
      throw new Error("SESSION_CLOSED");
    };

    await t.names();
    await settle();
    const pushes = t.adds().length;
    const errors = t.ben.logs.filter((l) => l.fields.where === "drive.fetchIndex");
    await t.names();
    await settle();

    expect({ pushes, errors, calls: t.index.calls.length }).toMatchObject({
      pushes: 0,
      errors: [
        {
          event: "error",
          fields: { where: "drive.fetchIndex", drive: t.adaKey.slice(0, 8), err: "SESSION_CLOSED" },
        },
      ],
      calls: 2,
    });
  });

  it("fetches nothing with nobody connected", async () => {
    const t = await benSawOnePhoto();
    await t.adaAddsUnseen("two.jpg");
    setFakeNodeConnected({ hub: t.hub, node: t.ben.node, connected: false });

    const shown = await t.names();
    await settle();

    expect({ shown, calls: t.index.calls.length }).toEqual({ shown: ["one.jpg"], calls: 0 });
  });

  it("fetches nothing on a phone the Admin removed", async () => {
    const t = await benSawOnePhoto();
    const [, own] = await t.ben.deps.drives.open(t.adaKey, {
      timeoutMs: 1_000,
      albumKey: albumKeyFor(t.ben.deps, { driveKey: t.adaKey }),
    });
    const benKey = (await t.ben.store.folders()).folders[0].driveKey;
    expect((await t.ada.store.removeMember(t.albumAtAda, benKey))[0]).toBeNull();
    await until(async () => (await t.ben.store.folders()).folders[0].notice?.kind === "removed");
    await settle();
    t.index.cut = true;
    t.index.calls.length = 0;

    await t.names();
    await settle();

    expect({ peers: own!.stats().peers > 0, calls: t.index.calls.length }).toEqual({
      peers: true,
      calls: 0,
    });
  });

  it("starts no fetch for an album this phone left while it was being listed", async () => {
    const t = await benSawOnePhoto();
    await t.adaAddsUnseen("two.jpg");
    let open = () => {};
    let reached = false;
    const gate = new Promise<void>((resolve) => (open = resolve));
    t.index.beforeThrow = () => {
      reached = true;
      return gate;
    };
    const listing = t.names();
    await until(() => reached);
    expect((await t.ben.store.leaveAlbum(t.albumAtBen))[0]).toBeNull();

    open();
    await listing.catch(() => {});
    await settle();

    expect(t.index.calls.length).toBe(0);
  });

  it("tells nothing when this phone left the album while the index was on its way", async () => {
    const t = await benSawOnePhoto();
    await t.adaAddsUnseen("two.jpg");
    let finish = (_: Answer) => {};
    t.index.answer = () => new Promise<Answer>((resolve) => (finish = resolve));
    await t.names();
    await until(() => t.index.calls.length === 1);
    expect((await t.ben.store.leaveAlbum(t.albumAtBen))[0]).toBeNull();
    await settle();
    t.ben.pushes.length = 0;

    finish("fetched");
    await settle();

    expect(t.adds()).toEqual([]);
  });
});
