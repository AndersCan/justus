/** The drive of a lost phone that deleted the album, on real drives: the album goes on as it was before. */
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, expect, it } from "vite-plus/test";
import { createHyperDriveStore, type HyperDriveStore } from "../src/adapters/hyper-drive-store.ts";
import { clearDeletedAlbum, writeDeleteNote } from "../src/albums/lifecycle.ts";
import { freezableDrive } from "../src/new-phone/frozen-drive.ts";
import type { Drive } from "../src/ports/drive-store.ts";

const undo: (() => unknown)[] = [];
afterEach(async () => {
  for (const run of undo.splice(0).reverse()) await run();
});

function newStore(): HyperDriveStore {
  const dir = mkdtempSync(join(tmpdir(), "lost-admin-"));
  undo.push(() => rmSync(dir, { recursive: true, force: true }));
  const store = createHyperDriveStore(dir);
  undo.push(() => store.close());
  return store;
}

function connect(one: any, other: any): () => void {
  const near = one.replicate(true);
  const far = other.replicate(false);
  near.pipe(far).pipe(near);
  const disconnect = () => {
    near.destroy();
    far.destroy();
  };
  undo.push(disconnect);
  return disconnect;
}

async function pathsIn(drive: Drive, dir: string): Promise<string[]> {
  const paths: string[] = [];
  for await (const { path } of drive.list(dir)) paths.push(path);
  return paths;
}

const PHOTO = "/photos/p1.jpg";
const MEMBERS = JSON.stringify({
  version: 1,
  members: { ["ab".repeat(32)]: { key: "ab".repeat(32), name: "Ben", addedAt: 1 } },
});

/** Ben's copy of the album's drive, with what the lost phone had written until now. */
async function bensCopy() {
  const [lostPhone, ben] = [newStore(), newStore()];
  const own = await lostPhone.openOwn("album");
  await own.put("/members.json", Buffer.from(MEMBERS));
  await own.put(PHOTO, Buffer.alloc(300_000, 7));
  const disconnect = connect(lostPhone, ben);
  const [error, live] = await ben.open(own.key, { timeoutMs: 5_000 });
  if (error) throw error;
  await expect.poll(() => live.version(), { timeout: 5_000 }).toBe(own.version());
  expect(await live.download(PHOTO, { timeoutMs: 5_000 })).toBe("here");
  expect(await live.readSmall("/members.json", 100_000, { timeoutMs: 2_000 })).toBe(MEMBERS);
  const state: { frozenAt?: number; isAgreed: boolean } = { isAgreed: false };
  const { drive, mayHaveChanged, close } = freezableDrive(live, {
    frozenAt: () => state.frozenAt,
    save: (version) => (state.frozenAt = version),
    isAgreed: () => state.isAgreed,
    async openAt(version) {
      const [failed, copy] = await ben.openAt(own.key, version, { timeoutMs: 5_000 });
      if (failed) throw failed;
      return copy;
    },
    release: (copy) => void ben.release(copy),
  });
  undo.push(close);
  return { own, live, drive, mayHaveChanged, state, disconnect };
}

it("keeps the lists and the photos from before the delete, shows late ones after a yes, and lets go after a no", async () => {
  const { own, live, drive, mayHaveChanged, state } = await bensCopy();
  state.frozenAt = 0;
  mayHaveChanged();
  const readMembers = () => drive.readSmall("/members.json", 100_000, { timeoutMs: 2_000 });
  expect(JSON.parse((await readMembers()) ?? "")).toEqual(JSON.parse(MEMBERS));

  await writeDeleteNote(own, { adminName: "Ada", at: 1 });
  await clearDeletedAlbum(own, { log: () => {} });
  await expect.poll(() => live.version(), { timeout: 5_000 }).toBe(own.version());
  expect(await pathsIn(live, "/")).toEqual(["/deleted.json"]);

  const [failed, cleared] = await drive.clearDeleted({ timeoutMs: 2_000 });
  expect(failed).toBeNull();
  expect(cleared?.paths).toContain(PHOTO);
  expect(await pathsIn(drive, "/photos")).toEqual([PHOTO]);
  expect(await drive.has(PHOTO)).toBe(true);
  expect((await drive.readBytes(PHOTO))?.length).toBe(300_000);
  expect(JSON.parse((await readMembers()) ?? "")).toEqual(JSON.parse(MEMBERS));
  expect(await drive.readSmall("/deleted.json", 1_000, { timeoutMs: 2_000 })).toBeUndefined();

  const late = "/photos/late.jpg";
  await own.put(late, Buffer.alloc(1_000, 8));
  await expect.poll(() => live.version(), { timeout: 5_000 }).toBe(own.version());
  expect(await pathsIn(drive, "/photos")).toEqual([PHOTO]);
  state.isAgreed = true;
  expect(await pathsIn(drive, "/photos")).toEqual([PHOTO, late]);
  expect(await drive.download(late, { timeoutMs: 5_000 })).toBe("here");
  expect((await drive.readBytes(late))?.length).toBe(1_000);

  let told = 0;
  drive.onChange(() => (told += 1));
  state.frozenAt = undefined;
  mayHaveChanged();
  expect(told).toBe(1);
  expect((await pathsIn(drive, "/")).toSorted()).toEqual(["/deleted.json", late]);
}, 40_000);

it("keeps the newest version that is here, and not one it only heard of", async () => {
  const { own, live, drive, mayHaveChanged, state, disconnect } = await bensCopy();
  const whole = live.version();
  const heard = new Promise<void>((done) => {
    const look = () => {
      if (live.version() === whole) return setImmediate(look);
      disconnect();
      done();
    };
    look();
  });
  for (let i = 0; i < 40; i += 1) await own.put(`/x/${i}`, Buffer.from("later"));
  await heard;
  state.frozenAt = 0;
  mayHaveChanged();
  expect(await drive.readSmall("/members.json", 100_000, { timeoutMs: 2_000 })).toBe(MEMBERS);
  expect(await pathsIn(drive, "/photos")).toEqual([PHOTO]);
  expect(state.frozenAt).toBeLessThan(live.version());
}, 40_000);

it("keeps the newest version also when the lists in it never came", async () => {
  const [lostPhone, ben] = [newStore(), newStore()];
  const own = await lostPhone.openOwn("album");
  await own.put("/members.json", Buffer.from(MEMBERS));
  await own.put(PHOTO, Buffer.alloc(1_000, 7));
  const disconnect = connect(lostPhone, ben);
  const [error, live] = await ben.open(own.key, { timeoutMs: 5_000 });
  if (error) throw error;
  await expect.poll(() => live.version(), { timeout: 5_000 }).toBe(own.version());
  expect(await pathsIn(live, "/photos")).toEqual([PHOTO]);
  disconnect();
  expect(await live.wholeVersion("/photos", ["/members.json"])).toBe(own.version());
}, 40_000);
