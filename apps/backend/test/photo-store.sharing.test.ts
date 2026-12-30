/**
 * The Admin can turn Sharing off for one person in an Originals album (ADR 0012):
 * that person's phones may not copy out what others added, their own photos still go.
 * Three phones on the checked fakes share one hub.
 */
import { afterEach, describe, expect, it } from "vite-plus/test";
import { join } from "node:path";
import { PhotoError } from "../src/photo-error.ts";
import { createPhotoStore, type PhotoStore, type PhotoStoreDeps } from "../src/photo-store.ts";
import { addFakeNode, createFakeHub, setFakeNodeConnected } from "./fakes/fake-world.ts";
import { fakeStoreDeps, restarted } from "./fakes/fake-store-deps.ts";
import { askThroughNewLink, phone, turnOff, turnOn } from "./fakes/limited-phone.ts";
import { gridPicture, photoOf } from "./originals-files.ts";

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

type Push = Parameters<PhotoStoreDeps["onChanged"]>[0];
type Deps = ReturnType<typeof fakeStoreDeps>;
type Hub = ReturnType<typeof createFakeHub>;
type Role = "reader" | "member";

async function until(check: () => boolean | Promise<boolean>) {
  const deadline = Date.now() + 5_000;
  while (!(await check())) {
    if (Date.now() >= deadline) throw new Error("Timed out waiting for the condition");
    await sleep(20);
  }
}

function must<T>(value: T | undefined): T {
  if (value === undefined) throw new Error("Expected a value");
  return value;
}

/** One person of the album, as `status` lists them. */
interface Row {
  key: string;
  isSharingOff?: true;
}

interface PhoneOptions {
  hub: Hub;
  deviceName: string;
  pushes: Push[];
}

function phoneDeps(options: PhoneOptions): Deps {
  const { hub, deviceName, pushes } = options;
  const node = addFakeNode(hub);
  setFakeNodeConnected({ hub, node, connected: true });
  return fakeStoreDeps({
    hub,
    node,
    deviceName,
    onChanged: (push: Push) => void pushes.push(push),
  });
}

interface OriginalOptions {
  store: PhotoStore;
  deps: Deps;
  folderId: string;
  name: string;
  seed: number;
}

/** Adds an original the way the app does for an Originals album: a staged file and its thumbnail. */
async function addOriginal(options: OriginalOptions) {
  const { store, deps, folderId, name, seed } = options;
  const staging = join(deps.cacheDir, "imports/originals");
  deps.fs.mkdirSync(staging, { recursive: true });
  const path = join(staging, name);
  const thumb = join(staging, `thumb-${name}`);
  deps.fs.writeFileSync(path, photoOf(4, seed));
  deps.fs.writeFileSync(thumb, gridPicture());
  const [error, added] = await store.addOriginal({ path, thumb, name, folderId });
  if (error) throw error;
  return added.photo;
}

interface World {
  hub: Hub;
  anna: PhotoStore;
  annaDeps: Deps;
  nils: PhotoStore;
  nilsDeps: Deps;
  mia: PhotoStore;
  nilsPushes: Push[];
  folderId: string;
  shareKey: string;
  annaKey: string;
  nilsFolderId: string;
  nilsKey: string;
  miaFolderId: string;
  miaKey: string;
}

const openStores: PhotoStore[] = [];
afterEach(async () => {
  await Promise.all(openStores.splice(0).map((store) => store.close()));
});

function track(store: PhotoStore): PhotoStore {
  openStores.push(store);
  return store;
}

interface AlbumOptions {
  /** How Nils gets in: as `role`, with Sharing off when `off`. `"none"`: he does not join yet. */
  nils?: { role: Role; off?: true } | "none";
}

/** Anna is the Admin of an Originals album, with one photo of hers. Nils joins as a Collaborator with Sharing on, unless told otherwise. */
async function album(options: AlbumOptions = {}): Promise<World> {
  const hub = createFakeHub();
  const nilsPushes: Push[] = [];
  const annaDeps = phoneDeps({ hub, deviceName: "Anna", pushes: [] });
  const nilsDeps = phoneDeps({ hub, deviceName: "Nils", pushes: nilsPushes });
  const miaDeps = phoneDeps({ hub, deviceName: "Mia", pushes: [] });
  const anna = track(createPhotoStore(annaDeps));
  const nils = track(createPhotoStore(nilsDeps));
  const mia = track(createPhotoStore(miaDeps));
  await anna.ready();
  await nils.ready();
  await mia.ready();

  const created = await anna.createFolder("Trip", { kind: "originals" });
  if (created[0]) throw created[0];
  const made = must(created[1]);
  const folderId = made.folder.id;
  const shareKey = made.folder.shareKey;
  await anna.setActive(folderId);
  await addOriginal({ store: anna, deps: annaDeps, folderId, name: "anna.jpg", seed: 1 });

  const annaFolder = must((await anna.folders()).folders.find((f) => f.id === folderId));
  const world: World = {
    hub,
    anna,
    annaDeps,
    nils,
    nilsDeps,
    mia,
    nilsPushes,
    folderId,
    shareKey,
    annaKey: must(annaFolder.driveKey),
    nilsFolderId: "",
    nilsKey: "",
    miaFolderId: "",
    miaKey: "",
  };
  const nilsJoin = options.nils ?? { role: "member" as const };
  if (nilsJoin !== "none") {
    const joined = await admit({ world, who: "nils", role: nilsJoin.role, off: nilsJoin.off });
    world.nilsKey = joined.key;
    world.nilsFolderId = joined.folderId;
  }
  return world;
}

interface AdmitOptions {
  world: World;
  who: "nils" | "mia";
  role: Role;
  /** Makes the Admin's answer carry `isSharingOff: true`. Left out, the last argument of `respond` has only `askedBy`. */
  off?: true;
}

/** Lets `who` in as `role` through the Admin's answer. Returns the joiner's key and folder id, with the folder active. */
async function admit(options: AdmitOptions): Promise<{ key: string; folderId: string }> {
  const { world, who, role, off } = options;
  const joiner = who === "nils" ? world.nils : world.mia;
  const annaFolder = must(
    (await world.anna.folders()).folders.find((f) => f.id === world.folderId),
  );
  const code = must(annaFolder.invite).code;
  const owner = String(world.anna.debugState().identityDrive);
  const asked = await joiner.ask({ code, owner });
  if (asked[0]) throw asked[0];

  const joinerIdentity = joiner.identity();
  let requesterKey = "";
  await until(async () => {
    const { requests } = await world.anna.requests();
    requesterKey = requests.find((r) => r.requesterIdentity === joinerIdentity)?.requesterKey ?? "";
    return requesterKey !== "";
  });

  const shown = { askedBy: joinerIdentity, ...(off ? { isSharingOff: true as const } : {}) };
  const [respondError] = await world.anna.respond(world.folderId, requesterKey, true, role, shown);
  if (respondError) throw respondError;

  let key = "";
  let folderId = "";
  await until(async () => {
    const found = (await joiner.folders()).folders.find(
      (f) => f.shareKey === world.shareKey && f.role === role,
    );
    // A Viewer has no drive in the album: the lists name them by the key they asked with.
    key = (role === "reader" ? found && requesterKey : found?.driveKey) ?? "";
    folderId = found?.id ?? "";
    return key !== "";
  });
  await joiner.setActive(folderId);
  return { key, folderId };
}

async function nilsEntry(world: World) {
  return must((await world.nils.folders()).folders.find((f) => f.id === world.nilsFolderId));
}

/** Waits until Nils's phone lists Anna's photo, and returns it. */
async function annaPhotoOnNils(world: World) {
  let found: { id: string } | undefined;
  await until(async () => {
    found = (await world.nils.list()).find((p) => p.name === "anna.jpg");
    return found !== undefined;
  });
  return must(found);
}

describe("Sharing off for one person", () => {
  it.each([
    ["Viewer", "reader"],
    ["Collaborator", "member"],
  ] as const)(
    "a %s let in with Sharing off cannot copy out Anna's photo",
    async (_label, role: Role) => {
      const world = await album({ nils: "none" });
      const joined = await admit({ world, who: "nils", role, off: true });
      world.nilsKey = joined.key;
      world.nilsFolderId = joined.folderId;
      expect((await nilsEntry(world)).isSharingOff).toBe(true);

      const annaPhoto = await annaPhotoOnNils(world);
      const [refused] = await world.nils.copyOut(annaPhoto.id, {
        batch: "off",
        folderId: world.nilsFolderId,
        memberKey: world.annaKey,
      });
      expect(refused).not.toBeNull();

      if (role === "member") {
        const own = await addOriginal({
          store: world.nils,
          deps: world.nilsDeps,
          folderId: world.nilsFolderId,
          name: "nils.jpg",
          seed: 2,
        });
        const [ownError] = await world.nils.copyOut(own.id, {
          batch: "own",
          folderId: world.nilsFolderId,
          memberKey: world.nilsKey,
        });
        expect(ownError).toBeNull();
      }
    },
    20_000,
  );

  it("Anna turns Sharing off and on: Nils's phone is pushed, and copy-out follows", async () => {
    const world = await album();
    expect((await nilsEntry(world)).isSharingOff).toBeUndefined();
    const annaPhoto = await annaPhotoOnNils(world);

    const pushesBefore = world.nilsPushes.length;
    const turnedOff = await world.anna.setSharing({
      folderId: world.folderId,
      memberKey: world.nilsKey,
      isOn: false,
    });
    expect(turnedOff[0]).toBeNull();
    await until(() => world.nilsPushes.length > pushesBefore);
    await until(async () => (await nilsEntry(world)).isSharingOff === true);
    const [refusedOff] = await world.nils.copyOut(annaPhoto.id, {
      batch: "off",
      folderId: world.nilsFolderId,
      memberKey: world.annaKey,
    });
    expect(refusedOff).not.toBeNull();

    const pushesAfterOff = world.nilsPushes.length;
    const turnedOn = await world.anna.setSharing({
      folderId: world.folderId,
      memberKey: world.nilsKey,
      isOn: true,
    });
    expect(turnedOn[0]).toBeNull();
    await until(() => world.nilsPushes.length > pushesAfterOff);
    await until(async () => (await nilsEntry(world)).isSharingOff === undefined);
    const [copiedError, copied] = await world.nils.copyOut(annaPhoto.id, {
      batch: "on",
      folderId: world.nilsFolderId,
      memberKey: world.annaKey,
    });
    expect(copiedError).toBeNull();
    expect(copied?.name).toMatch(/\.jpg$/);
  });

  it("survives Collaborator to Viewer and back, with Sharing off throughout", async () => {
    const world = await album();
    const turnedOff = await world.anna.setSharing({
      folderId: world.folderId,
      memberKey: world.nilsKey,
      isOn: false,
    });
    expect(turnedOff[0]).toBeNull();
    await until(async () => (await nilsEntry(world)).isSharingOff === true);
    const annaPhoto = await annaPhotoOnNils(world);

    expect((await world.anna.makeViewer(world.folderId, world.nilsKey))[0]).toBeNull();
    await until(async () => (await nilsEntry(world)).role === "reader");
    expect((await nilsEntry(world)).isSharingOff).toBe(true);

    expect((await world.anna.makeMember(world.folderId, world.nilsKey))[0]).toBeNull();
    await until(async () => (await nilsEntry(world)).role === "member");
    expect((await nilsEntry(world)).isSharingOff).toBe(true);

    const [refused] = await world.nils.copyOut(annaPhoto.id, {
      batch: "again",
      folderId: world.nilsFolderId,
      memberKey: world.annaKey,
    });
    expect(refused).not.toBeNull();
  });

  it("keeps Sharing off after a restart of both phones", async () => {
    const world = await album();
    const turnedOff = await world.anna.setSharing({
      folderId: world.folderId,
      memberKey: world.nilsKey,
      isOn: false,
    });
    expect(turnedOff[0]).toBeNull();
    await until(async () => (await nilsEntry(world)).isSharingOff === true);
    await annaPhotoOnNils(world);
    await sleep(500);

    await world.nils.close();
    await world.anna.close();
    world.anna = track(createPhotoStore(restarted(world.annaDeps)));
    world.nils = track(createPhotoStore(restarted(world.nilsDeps)));
    await world.anna.ready();
    await world.nils.ready();
    await world.anna.setActive(world.folderId);
    await world.nils.setActive(world.nilsFolderId);

    expect((await nilsEntry(world)).isSharingOff).toBe(true);
    const annaPhoto = await annaPhotoOnNils(world);
    const [refused] = await world.nils.copyOut(annaPhoto.id, {
      batch: "restart",
      folderId: world.nilsFolderId,
      memberKey: world.annaKey,
    });
    expect(refused).not.toBeNull();
    const rows = (await world.anna.status()).members;
    expect(rows.find((member: Row) => member.key === world.nilsKey)?.isSharingOff).toBe(true);
  });

  it("is marked on the Admin's phone for that one person only", async () => {
    const world = await album();
    const joinedMia = await admit({ world, who: "mia", role: "member" });
    world.miaKey = joinedMia.key;
    world.miaFolderId = joinedMia.folderId;
    const turnedOff = await world.anna.setSharing({
      folderId: world.folderId,
      memberKey: world.nilsKey,
      isOn: false,
    });
    expect(turnedOff[0]).toBeNull();
    await until(async () => (await nilsEntry(world)).isSharingOff === true);

    const miaFolder = must(
      (await world.mia.folders()).folders.find((f) => f.id === world.miaFolderId),
    );
    expect(miaFolder.isSharingOff).toBeUndefined();

    const annaRows = (await world.anna.status()).members;
    expect(annaRows.find((member: Row) => member.key === world.nilsKey)?.isSharingOff).toBe(true);
    expect(
      annaRows.filter((member: Row) => member.key !== world.nilsKey && member.isSharingOff),
    ).toEqual([]);

    const nilsRows = (await world.nils.status()).members;
    expect(nilsRows.some((member: Row) => member.isSharingOff)).toBe(false);
    const miaRows = (await world.mia.status()).members;
    expect(miaRows.some((member: Row) => member.isSharingOff)).toBe(false);
  });

  it("refuses setSharing by Nils, and by Anna for her own key", async () => {
    const world = await album();
    const byNils = await world.nils.setSharing({
      folderId: world.nilsFolderId,
      memberKey: world.nilsKey,
      isOn: false,
    });
    expect(byNils[0]?.code).toBe(PhotoError.NOT_CREATOR);

    const ownKey = await world.anna.setSharing({
      folderId: world.folderId,
      memberKey: world.annaKey,
      isOn: false,
    });
    expect(ownKey[0]).not.toBeNull();
    const rows = (await world.anna.status()).members;
    expect(rows.some((member: Row) => member.isSharingOff)).toBe(false);
  });

  it("is on by default when respond's last argument has no isSharingOff", async () => {
    const world = await album();
    expect((await nilsEntry(world)).isSharingOff).toBeUndefined();
    const annaPhoto = await annaPhotoOnNils(world);
    const [error, copied] = await world.nils.copyOut(annaPhoto.id, {
      batch: "default",
      folderId: world.nilsFolderId,
      memberKey: world.annaKey,
    });
    expect(error).toBeNull();
    expect(copied?.name).toMatch(/\.jpg$/);
  });
});

it.each(["/members.json", "/viewers.json"])(
  "somebody new is listed and let in while %s cannot be read",
  async (file) => {
    const hub = createFakeHub();
    const off = phone(hub, "Ada");
    const eve = phone(hub, "Eve");
    await Promise.all([off.store.ready(), eve.store.ready()]);
    const [failed, created] = await off.store.createFolder("Trip");
    if (failed) throw failed;
    const albumId = created.folder.id;
    await turnOff(off);
    const broken = new Set<string>();
    const ada = await turnOn(off, { devices: true, broken });
    track(ada.store);
    track(eve.store);
    await askThroughNewLink(eve, { admin: ada, albumId });
    broken.add(file);

    let asks: Awaited<ReturnType<PhotoStore["requests"]>>["requests"] = [];
    await until(async () => {
      asks = (await ada.store.requests()).requests;
      return asks.length === 1;
    });
    const [ask] = asks;
    expect(ask?.isSharingOff).toBeUndefined();
    const askedBy = ask?.requesterIdentity;
    const answer = await ada.store.respond(albumId, ask?.requesterKey ?? "", true, "member", {
      askedBy,
    });
    expect(answer).toEqual([null, { ok: true }]);
    await until(async () => (await eve.store.folders()).folders[0]?.role === "member");
  },
);
