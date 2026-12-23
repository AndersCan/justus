/**
 * Sealing the album key to someone just let in waits for their phone's details.
 * If they are removed meanwhile, the key the album changed to is not sealed to them.
 * If someone else is, the person who stays ends up with the new key, whichever write was slower.
 * Someone let in during a long photo write is told once their key is written, however late that is.
 */
import { join } from "node:path";
import { expect, it } from "vite-plus/test";
import { createPhotoStore } from "../src/photo-store.ts";
import { addFakeNode, createFakeHub, setFakeNodeConnected } from "./fakes/fake-world.ts";
import { FakeLoopbackServer, fakeStoreDeps, restarted } from "./fakes/fake-store-deps.ts";

interface PhoneOptions {
  deviceName: string;
}

interface SavedAlbumOptions {
  folderId: string;
}

interface SavedAlbum {
  id: string;
  albumKeys?: { id: string }[];
  moveOwed?: string[];
  keyEntries?: Record<string, string>;
}

type Hub = ReturnType<typeof createFakeHub>;
type Phone = ReturnType<typeof phone>;

function phone(hub: Hub, options: PhoneOptions) {
  const node = addFakeNode(hub);
  setFakeNodeConnected({ hub, node, connected: true });
  const deps = fakeStoreDeps({
    hub,
    node,
    deviceName: options.deviceName,
    server: new FakeLoopbackServer(),
  });
  return { deps, store: createPhotoStore(deps) };
}

async function until(done: () => boolean | Promise<boolean>): Promise<void> {
  await expect.poll(done, { timeout: 15_000, interval: 20 }).toBe(true);
}

function settled(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 300));
}

/** The album as the phone saved it. */
function savedAlbum(saver: Phone, options: SavedAlbumOptions): SavedAlbum {
  const saved: { folders: SavedAlbum[] } = JSON.parse(
    saver.deps.fs.readFileSync(join(saver.deps.storageDir, "justus.json"), "utf8"),
  );
  const album = saved.folders.find((folder) => folder.id === options.folderId);
  if (!album) throw new Error("album not saved");
  return album;
}

function identityOf(holder: Phone): string {
  return (holder.store.debugState() as { identityDrive: string }).identityDrive;
}

/** Anna made the album; Nils and Cleo joined through the invite. */
async function threeInAlbum() {
  const hub = createFakeHub();
  const anna = phone(hub, { deviceName: "Anna" });
  const nils = phone(hub, { deviceName: "Nils" });
  const cleo = phone(hub, { deviceName: "Cleo" });
  for (const member of [anna, nils, cleo]) await member.store.ready();
  const created = await anna.store.createFolder("Trip");
  const [, createdBody] = created;
  if (!createdBody) throw new Error("album not created");
  const folderId = createdBody.folder.id;
  const inviteCode = createdBody.folder.invite?.code;
  if (inviteCode === undefined) throw new Error("no invite");
  for (const joiner of [nils, cleo]) {
    await joiner.store.ask({ code: inviteCode, owner: identityOf(anna) });
    let requesterKey = "";
    await until(async () => {
      requesterKey = (await anna.store.requests()).requests[0]?.requesterKey ?? "";
      return requesterKey !== "";
    });
    expect((await anna.store.respond(folderId, requesterKey, true, "member"))[0]).toBeNull();
    await until(async () => (await joiner.store.folders()).folders.length === 1);
  }
  const cleoFolders = await cleo.store.folders();
  const cleoId = cleoFolders.folders[0]?.id ?? "";
  await anna.store.setActive(folderId);
  await cleo.store.setActive(cleoId);
  await nils.store.setActive((await nils.store.folders()).folders[0]?.id ?? "");
  return { hub, anna, nils, cleo, folderId, cleoId, inviteCode };
}

interface HeldReadsOptions {
  folderId: string;
  /** Their key entry is forgotten and reads of their device file wait until `letGo`. */
  identity: string;
}

/** The phone closed, with `identity`'s key forgotten, so the next start seals it again. */
async function forgetEntry(stopped: Phone, options: HeldReadsOptions): Promise<void> {
  const { folderId, identity } = options;
  await stopped.store.close();
  const file = join(stopped.deps.storageDir, "justus.json");
  const saved: { folders: SavedAlbum[] } = JSON.parse(stopped.deps.fs.readFileSync(file, "utf8"));
  const album = saved.folders.find((folder) => folder.id === folderId);
  delete album?.keyEntries?.[identity];
  stopped.deps.fs.writeFileSync(file, JSON.stringify(saved));
}

/** Anna's phone started again with one key still to be sealed, and that sealing caught halfway. */
async function sealingTo(stopped: Phone, options: HeldReadsOptions) {
  const { identity } = options;
  await forgetEntry(stopped, options);
  const deps = restarted(stopped.deps);
  const { promise: gate, resolve: letGo } = Promise.withResolvers<void>();
  const held: string[] = [];
  const open = deps.drives.open.bind(deps.drives);
  deps.drives.open = async (...args: unknown[]) => {
    const opened = await open(...args);
    const drive = opened[1];
    if (!drive || drive.key !== identity) return opened;
    const readSmall = drive.readSmall.bind(drive);
    drive.readSmall = async (path: string, ...rest: unknown[]) => {
      if (path === "/device.json") {
        held.push(path);
        await gate;
      }
      return readSmall(path, ...rest);
    };
    return opened;
  };
  const store = createPhotoStore(deps);
  await store.ready();
  return { anna: { deps, store }, held, letGo };
}

interface SlowWriteOptions extends HeldReadsOptions {
  /** Their entry's removal waits for the slow write, so the change of key ends last. */
  removed: string;
}

/** Waits for `done`, but not for ever: once writes take turns the later one cannot come first. */
async function untilOrLate(done: () => boolean): Promise<void> {
  const end = performance.now() + 2_000;
  while (!done() && performance.now() < end) {
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
}

/** Anna's phone started again, its first write of `identity`'s entry slower than the next one. */
async function slowlySealingTo(stopped: Phone, options: SlowWriteOptions) {
  const { identity, removed } = options;
  await forgetEntry(stopped, options);
  const deps = restarted(stopped.deps);
  const puts = { started: 0, finished: 0 };
  const wrapped = new Set<unknown>();
  const openOwn = deps.drives.openOwn.bind(deps.drives);
  deps.drives.openOwn = async (...args: Parameters<typeof openOwn>) => {
    const drive = await openOwn(...args);
    if (!args[0]?.startsWith("keyring/") || wrapped.has(drive)) return drive;
    wrapped.add(drive);
    const put = drive.put.bind(drive);
    const del = drive.del.bind(drive);
    drive.put = async (...putArgs: Parameters<typeof put>) => {
      if (!putArgs[0].includes(identity)) return put(...putArgs);
      puts.started += 1;
      if (puts.started === 1) await untilOrLate(() => puts.finished >= 1);
      const written = await put(...putArgs);
      puts.finished += 1;
      return written;
    };
    drive.del = async (...delArgs: Parameters<typeof del>) => {
      if (delArgs[0].includes(removed)) {
        await untilOrLate(() => puts.finished >= 2);
        await settled();
      }
      return del(...delArgs);
    };
    return drive;
  };
  const store = createPhotoStore(deps);
  await store.ready();
  return { anna: { deps, store }, puts };
}

it("a person removed while the key is being sealed to them does not get the key the album changed to", async () => {
  const s = await threeInAlbum();
  const { folderId } = s;
  const cleo = identityOf(s.cleo);
  await until(() => savedAlbum(s.anna, { folderId }).keyEntries?.[cleo] !== undefined);
  const { anna, held, letGo } = await sealingTo(s.anna, { folderId, identity: cleo });
  await until(() => held.length > 0);
  await anna.store.setActive(folderId);
  const { members } = await anna.store.status();
  const cleosKey = members.find((member: { name: string }) => member.name === "Cleo")?.key ?? "";
  const oldKeyId = savedAlbum(anna, { folderId }).albumKeys?.[0]?.id;

  expect((await anna.store.removeMember(folderId, cleosKey))[0]).toBeNull();
  const album = savedAlbum(anna, { folderId });
  expect(album.albumKeys?.[0]?.id).not.toBe(oldKeyId);
  letGo();
  await settled();
  // Not the new key above all, and no entry at all: Cleo is not in the album.
  expect(savedAlbum(anna, { folderId }).keyEntries?.[cleo]).not.toBe(album.albumKeys?.[0]?.id);
  expect(savedAlbum(anna, { folderId }).keyEntries?.[cleo]).toBeUndefined();
  await Promise.all([anna.store.close(), s.nils.store.close(), s.cleo.store.close()]);
}, 60_000);

it("a person who stays gets new photos when the album changes its key while the old one is being sealed to them", async () => {
  const s = await threeInAlbum();
  const { folderId } = s;
  const nils = identityOf(s.nils);
  await until(() => savedAlbum(s.anna, { folderId }).keyEntries?.[nils] !== undefined);
  const { anna, puts } = await slowlySealingTo(s.anna, {
    folderId,
    identity: nils,
    removed: identityOf(s.cleo),
  });
  await until(() => puts.started > 0);
  await anna.store.setActive(folderId);
  const { members } = await anna.store.status();
  const cleosKey = members.find((member: { name: string }) => member.name === "Cleo")?.key ?? "";

  expect((await anna.store.removeMember(folderId, cleosKey))[0]).toBeNull();
  // Both keys were written: the slow one, and the one the album changed to.
  await until(() => puts.finished >= 2);
  await anna.store.addBytes("after.jpg", new Uint8Array([4, 5, 6]));
  await until(async () => {
    const photos = await s.nils.store.list();
    return photos.some((photo: { name: string }) => photo.name === "after.jpg");
  });
  await Promise.all([anna.store.close(), s.nils.store.close(), s.cleo.store.close()]);
}, 60_000);

/** Anna's phone started again; its next photo write waits until `letGo`. */
async function writingSlowly(stopped: Phone) {
  await stopped.store.close();
  const deps = restarted(stopped.deps);
  const { promise: gate, resolve: letGo } = Promise.withResolvers<void>();
  const held: string[] = [];
  const wrapped = new Set<unknown>();
  function holdPhotos(drive: Awaited<ReturnType<typeof deps.drives.openOwn>>): void {
    if (wrapped.has(drive)) return;
    wrapped.add(drive);
    const put = drive.put.bind(drive);
    drive.put = async (...putArgs: Parameters<typeof put>) => {
      if (putArgs[0].startsWith("/photos/")) {
        held.push(putArgs[0]);
        await gate;
      }
      return put(...putArgs);
    };
  }
  const openOwn = deps.drives.openOwn.bind(deps.drives);
  const open = deps.drives.open.bind(deps.drives);
  deps.drives.openOwn = async (...args: Parameters<typeof openOwn>) => {
    const drive = await openOwn(...args);
    holdPhotos(drive);
    return drive;
  };
  deps.drives.open = async (...args: Parameters<typeof open>) => {
    const opened = await open(...args);
    if (opened[1]) holdPhotos(opened[1]);
    return opened;
  };
  const store = createPhotoStore(deps);
  await store.ready();
  return { anna: { deps, store }, held, letGo };
}

it("a person let in while a photo is written for longer than the wait for their key still gets in", async () => {
  const s = await threeInAlbum();
  const { folderId } = s;
  const dora = phone(s.hub, { deviceName: "Dora" });
  await dora.store.ready();
  await dora.store.ask({ code: s.inviteCode, owner: identityOf(s.anna) });
  await until(async () => (await s.anna.store.requests()).requests.length === 1);
  const requesterKey = (await s.anna.store.requests()).requests[0]?.requesterKey ?? "";
  const { anna, held, letGo } = await writingSlowly(s.anna);
  await anna.store.setActive(folderId);
  const adding = anna.store.addBytes("big.jpg", new Uint8Array([9, 9, 9]));
  await until(() => held.length > 0);

  expect((await anna.store.respond(folderId, requesterKey, true, "member"))[0]).toBeNull();
  // Longer than the 15 s the answer waits for the key.
  await new Promise((resolve) => setTimeout(resolve, 16_500));
  expect((await dora.store.folders()).folders).toHaveLength(0);
  letGo();
  expect((await adding)[0]).toBeNull();
  await until(async () => (await dora.store.folders()).folders.length === 1);
  await Promise.all([anna, s.nils, s.cleo, dora].map((each) => each.store.close()));
}, 60_000);
