/** The drive of a lost phone that deleted the album, on real drives: the album goes on as it was before. */
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Transform } from "node:stream";
import { afterEach, expect, it } from "vite-plus/test";
import { createHyperDriveStore, type HyperDriveStore } from "../src/adapters/hyper-drive-store.ts";
import { clearDeletedAlbum, writeDeleteNote } from "../src/albums/lifecycle.ts";
import { freezableDrive } from "../src/new-phone/frozen-drive.ts";
import type { Drive, ListOptions } from "../src/ports/drive-store.ts";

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

interface ConnectOptions {
  /** How long each message from `one` waits for its turn. */
  slowMs?: number;
}

function connect(one: any, other: any, { slowMs = 0 }: ConnectOptions = {}): () => void {
  const near = one.replicate(true);
  const far = other.replicate(false);
  const slow = new Transform({
    transform: (chunk, _encoding, done) => void setTimeout(() => done(null, chunk), slowMs),
  });
  if (slowMs > 0) near.pipe(slow).pipe(far).pipe(near);
  else near.pipe(far).pipe(near);
  const disconnect = () => {
    near.destroy();
    far.destroy();
  };
  undo.push(disconnect);
  return disconnect;
}

async function pathsIn(drive: Drive, dir: string, options?: ListOptions): Promise<string[]> {
  const paths: string[] = [];
  for await (const { path } of drive.list(dir, options)) paths.push(path);
  return paths;
}

const PHOTO = "/photos/p1.jpg";
const MEMBERS = JSON.stringify({
  version: 1,
  members: { ["ab".repeat(32)]: { key: "ab".repeat(32), name: "Ben", addedAt: 1 } },
});

function freezable(store: HyperDriveStore, live: Drive) {
  const state: { frozenAt?: number; isAgreed: boolean } = { isAgreed: false };
  const { drive, mayHaveChanged, close } = freezableDrive(live, {
    frozenAt: () => state.frozenAt,
    save: (version) => (state.frozenAt = version),
    isAgreed: () => state.isAgreed,
    async openAt(version) {
      const [failed, copy] = await store.openAt(live.key, version, { timeoutMs: 5_000 });
      if (failed) throw failed;
      return copy;
    },
    release: (copy) => void store.release(copy),
  });
  undo.push(close);
  return { drive, mayHaveChanged, state };
}

/** Resolves as soon as the drive knows of a newer version, before the rest of it comes. */
function hearsOfNewer(live: Drive): Promise<void> {
  const before = live.version();
  return new Promise((done) => {
    const look = () => (live.version() === before ? setImmediate(look) : done());
    look();
  });
}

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
  return { lostPhone, ben, own, live, disconnect, ...freezable(ben, live) };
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

it("reads what is here until the rest of the version it knew comes, and nothing written later", async () => {
  const { lostPhone, ben, own, live, drive, mayHaveChanged, state, disconnect } = await bensCopy();
  const readMembers = () => drive.readSmall("/members.json", 100_000, { timeoutMs: 2_000 });
  const onlyHere = { wait: false, older: true } as const;
  disconnect();
  const others = Array.from({ length: 40 }, (_, at) => `/photos/q${at + 10}.jpg`);
  for (const path of others) await own.put(path, Buffer.from(path));
  const known = own.version();
  const hearing = hearsOfNewer(live);
  const leave = connect(lostPhone, ben);
  await hearing;
  state.frozenAt = 0;
  mayHaveChanged();
  leave();
  expect(state.frozenAt).toBe(known);
  expect(await pathsIn(drive, "/photos", onlyHere)).toEqual([PHOTO]);
  expect(await pathsIn(drive, "/photos")).toEqual([PHOTO]);
  expect(await readMembers()).toBe(MEMBERS);
  // A yes does not wait for the rest either.
  state.isAgreed = true;
  expect(await pathsIn(drive, "/photos", onlyHere)).toEqual([PHOTO]);
  state.isAgreed = false;

  await own.put("/members.json", Buffer.from("{}"));
  await own.del(PHOTO);
  await own.put("/photos/later.jpg", Buffer.from("later"));
  connect(lostPhone, ben);
  await expect.poll(() => live.version(), { timeout: 5_000 }).toBe(own.version());
  expect(await pathsIn(drive, "/photos")).toEqual([PHOTO, ...others]);
  expect(await readMembers()).toBe(MEMBERS);
  expect(state.frozenAt).toBe(known);
}, 40_000);

/** With new lists and 40 more photos, written while Ben was away: his computer has them, and nothing newer. */
async function bensCopyBehind() {
  const bens = await bensCopy();
  const { lostPhone, own, disconnect } = bens;
  disconnect();
  await own.put("/members.json", Buffer.from("{}"));
  const others = Array.from({ length: 40 }, (_, at) => `/photos/q${at + 10}.jpg`);
  for (const path of others) await own.put(path, Buffer.from(path));
  const mac = newStore();
  const leaveMac = connect(lostPhone, mac);
  const [error, macs] = await mac.open(own.key, { timeoutMs: 5_000 });
  if (error) throw error;
  await expect.poll(() => macs.version(), { timeout: 5_000 }).toBe(own.version());
  await macs.fetchIndex({ timeoutMs: 10_000 });
  expect(await macs.readSmall("/members.json", 100_000, { timeoutMs: 5_000 })).toBe("{}");
  leaveMac();
  return { ...bens, mac };
}

it("tells when the rest comes, also from a phone that knows nothing newer, and not of what the lost phone writes", async () => {
  const { lostPhone, ben, own, live, drive, mayHaveChanged, state, mac } = await bensCopyBehind();
  const hearing = hearsOfNewer(live);
  const leave = connect(lostPhone, ben);
  await hearing;
  leave();
  state.frozenAt = 0;
  mayHaveChanged();

  // As the app does: it reads once, and again only when it is told.
  const seen = { told: 0, members: "", photos: 0 };
  async function look(): Promise<void> {
    const members = await drive.readSmall("/members.json", 100_000, { timeoutMs: 2_000 });
    const photos = await pathsIn(drive, "/photos");
    Object.assign(seen, { members, photos: photos.length });
  }
  let looking = look();
  await looking;
  expect(seen).toEqual({ told: 0, members: MEMBERS, photos: 1 });
  drive.onChange(() => {
    seen.told += 1;
    looking = looking.then(look);
  });
  connect(mac, ben);
  await expect.poll(() => seen, { timeout: 20_000 }).toMatchObject({ members: "{}", photos: 41 });

  await looking;
  const { told } = seen;
  connect(lostPhone, ben);
  for (let i = 0; i < 5; i += 1) await own.put(`/photos/later${i}.jpg`, Buffer.from("later"));
  await expect.poll(() => live.version(), { timeout: 5_000 }).toBe(own.version());
  expect(seen).toEqual({ told, members: "{}", photos: 41 });
}, 60_000);

it("reads the list as it was before when the bytes of the newest one never came", async () => {
  const { lostPhone, ben, own, live, drive, mayHaveChanged, state, disconnect } = await bensCopy();
  await own.put("/members.json", Buffer.from("{}"));
  await own.put("/photos/p2.jpg", Buffer.from("p2"));
  await expect.poll(() => live.version(), { timeout: 5_000 }).toBe(own.version());
  await live.fetchIndex({ timeoutMs: 5_000 });
  disconnect();
  state.frozenAt = 0;
  mayHaveChanged();
  const read = () => drive.readSmall("/members.json", 100_000, { timeoutMs: 2_000 });
  expect(await pathsIn(drive, "/photos", { wait: false })).toEqual([PHOTO, "/photos/p2.jpg"]);
  expect(await read()).toBe(MEMBERS);
  connect(lostPhone, ben);
  await expect.poll(read, { timeout: 10_000 }).toBe("{}");
}, 40_000);

/** Frozen behind, and the lost phone wrote 20 more photos: of all that Ben heard only the length. */
async function bensCopyWrittenOn() {
  const bens = await bensCopyBehind();
  const { lostPhone, ben, own, live, mayHaveChanged, state } = bens;
  async function hear(): Promise<void> {
    const hearing = hearsOfNewer(live);
    const leave = connect(lostPhone, ben);
    await hearing;
    leave();
  }
  await hear();
  state.frozenAt = 0;
  mayHaveChanged();
  const known = own.version();
  for (let i = 0; i < 20; i += 1) await own.put(`/photos/later${i}.jpg`, Buffer.from("later"));
  await hear();
  expect(live.version()).toBe(own.version());
  await expect.poll(() => live.stats().peers).toBe(0);
  return { ...bens, known };
}

it("has the whole list from a slow phone, though the lost phone wrote on and only that was heard", async () => {
  const { ben, live, drive, mac, known } = await bensCopyWrittenOn();
  expect(drive.stats().length).toBe(known);

  connect(mac, ben, { slowMs: 20 });
  await expect.poll(() => live.stats().peers, { timeout: 5_000 }).toBeGreaterThan(0);
  expect(await drive.fetchIndex({ timeoutMs: 20_000 })).toBe("fetched");
  expect(await pathsIn(drive, "/photos", { wait: false })).toHaveLength(41);
  // Nothing of it is missing, so nothing is waited for.
  expect(await drive.fetchIndex({ timeoutMs: 20_000 })).toBe("nothing");
  expect(await pathsIn(drive, "/photos")).toHaveLength(41);
}, 60_000);

it("after a yes says that the kept list came, and then still fetches what the lost phone wrote later", async () => {
  const { lostPhone, ben, own, live, drive, state, mac, known } = await bensCopyWrittenOn();
  state.isAgreed = true;
  connect(mac, ben, { slowMs: 20 });
  await expect.poll(() => live.stats().peers, { timeout: 5_000 }).toBeGreaterThan(0);
  expect(drive.stats().length).toBe(known);
  expect(await drive.fetchIndex({ timeoutMs: 5_000 })).toBe("fetched");
  const onlyHere = { wait: false, older: true } as const;
  expect(await pathsIn(drive, "/photos", onlyHere)).toHaveLength(41);

  // Another length than the one just fetched: the album fetches each length once.
  expect(drive.stats().length).toBe(own.version());
  expect(await drive.fetchIndex({ timeoutMs: 300 })).toBe("timedOut");
  connect(lostPhone, ben);
  expect(await drive.fetchIndex({ timeoutMs: 10_000 })).toBe("fetched");
  expect(await pathsIn(drive, "/photos", { wait: false })).toHaveLength(61);
}, 60_000);

it("tells when a slow phone sends the bytes of the list after the read gave up", async () => {
  const { lostPhone, ben, own, live, drive, mayHaveChanged, state, disconnect } = await bensCopy();
  disconnect();
  await own.put("/members.json", Buffer.from("{}"));
  const leave = connect(lostPhone, ben);
  await expect.poll(() => live.version(), { timeout: 5_000 }).toBe(own.version());
  await live.fetchIndex({ timeoutMs: 5_000 });
  leave();
  await expect.poll(() => live.stats().peers).toBe(0);
  state.frozenAt = 0;
  mayHaveChanged();

  let told = 0;
  drive.onChange(() => (told += 1));
  connect(lostPhone, ben, { slowMs: 400 });
  await expect.poll(() => live.stats().peers, { timeout: 10_000 }).toBe(1);
  const read = (older?: false) =>
    drive.readSmall("/members.json", 100_000, { timeoutMs: 100, older });
  await expect(read(false)).rejects.toThrow("no answer");
  expect(await read()).toBe(MEMBERS);
  expect(told).toBe(0);
  await expect.poll(() => told, { timeout: 15_000 }).toBe(1);
  expect(await read(false)).toBe("{}");
}, 60_000);
