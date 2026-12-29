/**
 * Someone can be in an album under two drives. Removing them takes out both, so
 * neither one keeps them in the album.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, it } from "vite-plus/test";
import { writeDeviceList, writeMyPerson } from "../src/devices/device-texts.ts";
import { createPhotoStore } from "../src/photo-store.ts";
import {
  addFakeNode,
  albumKeyFor,
  createFakeHub,
  setFakeNodeConnected,
} from "./fakes/fake-world.ts";
import { FakeLoopbackServer, fakeStoreDeps, restarted } from "./fakes/fake-store-deps.ts";

const MP4 = readFileSync(
  fileURLToPath(new URL("../../../packages/core/fixtures/video/clean.mp4", import.meta.url)),
);
const POSTER = Buffer.concat([Buffer.from("ffd8ff", "hex"), Buffer.alloc(320, 0x61)]);

interface PhoneOptions {
  deviceName: string;
}

interface SavedAlbumOptions {
  folderId: string;
}

interface SavedAlbum {
  id: string;
  shareKey: string;
  notes?: Record<string, { state: string }>;
  holders?: Record<string, string>;
  albumKeys?: { id: string }[];
  moveOwed?: string[];
  whoLeft?: string[];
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
    videoSwitch: "on",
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

interface AddBothOptions {
  name: string;
  /** Any number no other call uses: the same photo or video is not added twice. */
  seed: number;
}

/** Adds a photo and a video, each called `name`, to the album that is open. */
async function addBoth(adder: Phone, options: AddBothOptions): Promise<void> {
  const { name, seed } = options;
  const { store, deps } = adder;
  expect((await store.addBytes(`${name}.jpg`, new Uint8Array([seed, 5, 6])))[0]).toBeNull();
  const path = join(deps.cacheDir, "shrunk.mp4");
  const poster = join(deps.cacheDir, "shrunk.jpg");
  deps.fs.writeFileSync(path, MP4);
  deps.fs.writeFileSync(poster, POSTER);
  const sha256 = seed.toString(16).padStart(2, "0").repeat(32);
  const source = { name: `${name}.mov`, sha256, size: 9_000_000, takenAt: "2026-07-01" };
  expect((await store.addVideo({ path, poster, quality: "default", source }))[0]).toBeNull();
}

async function namesOn(viewer: Phone): Promise<string[]> {
  const names = (await viewer.store.list()).map((photo) => photo.name);
  return names.toSorted((one, other) => one.localeCompare(other));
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
  return { anna, nils, cleo, folderId, cleoId, inviteCode };
}

type SavedState = { folders: object[]; asks: object[] };

interface StartedWithOptions {
  change: (saved: SavedState) => SavedState;
}

/** The phone started again after `change` rewrote what it saved. */
async function startedWith(stopped: Phone, options: StartedWithOptions): Promise<Phone> {
  await stopped.store.close();
  const file = join(stopped.deps.storageDir, "justus.json");
  const saved: SavedState = JSON.parse(stopped.deps.fs.readFileSync(file, "utf8"));
  stopped.deps.fs.writeFileSync(file, JSON.stringify(options.change(saved)));
  const deps = restarted(stopped.deps);
  const started = { deps, store: createPhotoStore(deps) };
  await started.store.ready();
  return started;
}

/** The drive keys Anna's phone lists Cleo under. */
async function cleosPlaces(anna: Phone): Promise<string[]> {
  const { members } = await anna.store.status();
  return members
    .filter((member: { name: string }) => member.name === "Cleo")
    .map((member: { key: string }) => member.key);
}

/** Cleo is let in a second time, under another drive; `first` is her first place. */
async function letCleoInTwice(s: Awaited<ReturnType<typeof threeInAlbum>>) {
  const [first = ""] = await cleosPlaces(s.anna);
  const [, turnedOff] = await s.anna.store.turnOffInvite(s.folderId);
  const code = turnedOff?.invite.code ?? "";
  // Anna's album is from before the app kept its answers, so a new ask of someone in it is shown to her.
  const anna = await startedWith(s.anna, {
    change: (saved) => ({
      ...saved,
      folders: saved.folders.map((folder) => ({ ...folder, answers: undefined })),
    }),
  });
  // Cleo's phone forgets the album without telling anyone, and asks again through the newer link.
  const cleo = await startedWith(s.cleo, {
    change: (saved) => ({ ...saved, folders: [], asks: [] }),
  });
  await anna.store.setActive(s.folderId);
  await cleo.store.ask({ code, owner: identityOf(anna) });
  await until(async () => (await anna.store.requests()).requests.length === 1);
  const [request] = (await anna.store.requests()).requests;
  const second = request?.requesterKey ?? "";
  expect((await anna.store.respond(s.folderId, second, true, "member"))[0]).toBeNull();
  await until(async () => (await cleo.store.folders()).folders.length === 1);
  await until(async () => (await cleosPlaces(anna)).length === 2);
  // The list that names her new place arrives a moment after the album itself.
  await until(async () => (await cleo.store.folders()).folders[0]?.role === "member");
  await cleo.store.setActive((await cleo.store.folders()).folders[0]?.id ?? "");

  return { anna, cleo, first };
}

it("removing a person who is in the album twice takes both places, and their phone hears it", async () => {
  const s = await threeInAlbum();
  const { anna, cleo, first } = await letCleoInTwice(s);

  expect((await anna.store.removeMember(s.folderId, first))[0]).toBeNull();
  await until(() => savedAlbum(anna, { folderId: s.folderId }).moveOwed === undefined);
  await anna.store.addBytes("after.jpg", new Uint8Array([4, 5, 6]));
  await until(async () => (await s.nils.store.list()).some((photo) => photo.name === "after.jpg"));
  await new Promise((resolve) => setTimeout(resolve, 8_000));
  expect((await cleo.store.list()).map((photo) => photo.name)).not.toContain("after.jpg");
  expect(await cleosPlaces(anna)).toEqual([]);
  expect((await cleo.store.folders()).folders.map((folder) => folder.notice?.kind)).toEqual([
    "removed",
  ]);
  await Promise.all([anna.store.close(), s.nils.store.close(), cleo.store.close()]);
}, 90_000);

it("the videos of a person who is in the album twice go with their photos, and no new video reaches them", async () => {
  const s = await threeInAlbum();
  await addBoth(s.cleo, { name: "first", seed: 11 });
  await until(async () => (await namesOn(s.anna)).length === 2);
  const { anna, cleo, first } = await letCleoInTwice(s);
  await addBoth(cleo, { name: "second", seed: 12 });
  await addBoth(s.nils, { name: "nils", seed: 13 });
  const everything = ["first", "nils", "second"].flatMap((name) => [`${name}.jpg`, `${name}.mov`]);
  await expect.poll(() => namesOn(anna), { timeout: 15_000 }).toEqual(everything);

  expect((await anna.store.removeMember(s.folderId, first))[0]).toBeNull();
  await until(() => savedAlbum(anna, { folderId: s.folderId }).moveOwed === undefined);
  await addBoth(anna, { name: "after", seed: 14 });
  const staying = ["after.jpg", "after.mov", "nils.jpg", "nils.mov"];
  await expect.poll(() => namesOn(s.nils), { timeout: 15_000 }).toEqual(staying);
  await expect.poll(() => namesOn(anna), { timeout: 15_000 }).toEqual(staying);
  const after = (await anna.store.list()).find((photo) => photo.name === "after.mov");
  await new Promise((resolve) => setTimeout(resolve, 8_000));
  expect(await namesOn(cleo)).not.toContain("after.mov");
  const [nilsHas, cleoHas] = [s.nils, cleo].map(({ deps }) =>
    [...deps.node.replicas.values()].flatMap((replica) =>
      [...replica.files.keys()].filter((path) => path.includes(after?.id ?? "no id")),
    ),
  );
  expect(nilsHas).toEqual(
    expect.arrayContaining([`/photos/${after?.id}.mp4`, `/thumbs/${after?.id}.jpg`]),
  );
  expect(cleoHas).toEqual([]);
  await Promise.all([anna.store.close(), s.nils.store.close(), cleo.store.close()]);
}, 90_000);

it("a person let back in stays in, also when the note of their removal was left behind", async () => {
  const s = await threeInAlbum();
  const [cleosKey] = await cleosPlaces(s.anna);
  expect((await s.anna.store.removeMember(s.folderId, cleosKey ?? ""))[0]).toBeNull();
  const removals = { [identityOf(s.cleo)]: { name: "Cleo", at: Date.now() } };
  const code = (await s.anna.store.folders()).folders[0]?.invite?.code ?? "";
  // Cleo asks as a removed person: her phone knows it by now.
  await until(async () => (await s.cleo.store.folders()).folders[0]?.notice?.kind === "removed");
  await s.cleo.store.ask({ code, owner: identityOf(s.anna) });
  await until(async () => (await s.anna.store.requests()).requests.length === 1);
  const [request] = (await s.anna.store.requests()).requests;
  const asked = request?.requesterKey ?? "";
  expect((await s.anna.store.respond(s.folderId, asked, true, "member"))[0]).toBeNull();
  await until(async () => (await cleosPlaces(s.anna)).length === 1);
  const { shareKey } = (await s.anna.store.folders()).folders[0] ?? {};
  async function albumAgain() {
    const { folders } = await s.cleo.store.folders();
    return folders.find((folder) => folder.role === "member" && folder.shareKey === shareKey);
  }
  await until(async () => (await albumAgain()) !== undefined);
  await s.cleo.store.setActive((await albumAgain())?.id ?? "");
  // Anna's app closed before it cleared the note.
  const anna = await startedWith(s.anna, {
    change: (saved) => ({
      ...saved,
      folders: saved.folders.map((folder) => ({ ...folder, removals })),
    }),
  });
  await anna.store.setActive(s.folderId);
  const { members } = await anna.store.status();
  const nilsKey = members.find((member: { name: string }) => member.name === "Nils")?.key ?? "";

  expect((await anna.store.removeMember(s.folderId, nilsKey))[0]).toBeNull();
  await anna.store.addBytes("after.jpg", new Uint8Array([4, 5, 6]));
  await until(async () => (await s.cleo.store.list()).some((photo) => photo.name === "after.jpg"));
  await Promise.all([anna.store.close(), s.nils.store.close(), s.cleo.store.close()]);
}, 90_000);

/** The app is killed as soon as the album drive got its first write of `path`: no later write reaches the disk until `revive`. */
async function killedAfter(victim: Phone, options: { shareKey: string; path: string }) {
  const { deps } = victim;
  let isKilled = false;
  const rename = deps.fs.renameSync.bind(deps.fs);
  deps.fs.renameSync = (from: string, to: string) => {
    if (isKilled) throw new Error("the app was killed");
    rename(from, to);
  };
  const [failed, drive] = await deps.drives.open(options.shareKey, {
    albumKey: albumKeyFor(deps, { driveKey: options.shareKey }),
  });
  if (failed) throw failed;
  const put = drive.put.bind(drive);
  drive.put = async (...file: Parameters<typeof put>) => {
    if (isKilled) throw new Error("the app was killed");
    const done = await put(...file);
    if (file[0] === options.path) isKilled = true;
    return done;
  };
  return {
    revive: () => {
      isKilled = false;
      drive.put = put;
    },
  };
}

it("a Remove of a person in the album twice, killed between their two places, takes both at the next start", async () => {
  const s = await threeInAlbum();
  const { anna, cleo, first } = await letCleoInTwice(s);
  const { shareKey } = savedAlbum(anna, { folderId: s.folderId });
  const app = await killedAfter(anna, { shareKey, path: "/removed-people.json" });

  await anna.store.removeMember(s.folderId, first).catch(() => undefined);
  await anna.store.close();
  app.revive();
  const deps = restarted(anna.deps);
  const again = { deps, store: createPhotoStore(deps) };
  await again.store.ready();
  await again.store.setActive(s.folderId);

  await until(async () => (await cleosPlaces(again)).length === 0);
  await until(
    () => savedAlbum(again, { folderId: s.folderId }).notes?.[identityOf(cleo)]?.state === "out",
  );
  await Promise.all([again.store.close(), s.nils.store.close(), cleo.store.close()]);
}, 90_000);

interface OwnerOptions {
  person: Phone;
  computer: Phone;
  /** False when the person took the computer off their list again. */
  isListed: boolean;
}

/** Starts the phone again, now knowing that the one is, or was, the other's computer. */
async function startedKnowing(stopped: Phone, options: OwnerOptions): Promise<Phone> {
  const { person, computer, isListed } = options;
  const [owner, mac] = [identityOf(person), identityOf(computer)];
  const [listError, list] = await writeDeviceList(
    (text: Uint8Array) => person.deps.drives.signAsIdentity(text),
    {
      v: 1,
      person: owner,
      from: owner,
      counter: 1,
      computers: isListed ? [{ identity: mac, name: "Mac" }] : [],
      shutOut: [],
    },
  );
  const [wordError, word] = await writeMyPerson(
    (text: Uint8Array) => computer.deps.drives.signAsIdentity(text),
    { v: 1, person: owner, from: mac, counter: 1 },
  );
  if (listError || wordError) throw listError ?? wordError;
  await stopped.store.close();
  const deps = restarted(stopped.deps);
  const people = [{ person: owner, lists: [list], words: [word], shutOut: [] }];
  const file = join(deps.storageDir, "devices.json");
  deps.fs.writeFileSync(file, JSON.stringify({ version: 1, people }));
  const again = { deps, store: createPhotoStore(deps) };
  await again.store.ready();
  return again;
}

it.each([
  { why: "that had joined by itself", isListed: true },
  { why: "they took off their list before", isListed: false },
])(
  "removing a person takes out their computer $why too",
  async ({ isListed }) => {
    const s = await threeInAlbum();
    const { nils: computer, cleo: person } = s;
    const anna = await startedKnowing(s.anna, { person, computer, isListed });
    function stateOf(one: Phone) {
      return savedAlbum(anna, { folderId: s.folderId }).notes?.[identityOf(one)]?.state;
    }
    async function keyOf(one: Phone) {
      const summary = (await anna.store.folders()).folders.find(({ id }) => id === s.folderId);
      return (
        summary?.identities?.find((each: { identity: string }) => each.identity === identityOf(one))
          ?.key ?? ""
      );
    }
    await until(async () => (await keyOf(person)) !== "" && (await keyOf(computer)) !== "");

    expect((await anna.store.removeMember(s.folderId, await keyOf(person)))[0]).toBeNull();
    await until(() => stateOf(person) === "out" && stateOf(computer) === "out");
    await Promise.all([anna.store.close(), computer.store.close(), person.store.close()]);
  },
  60_000,
);

it("blocking a person ends the yes their other device did not collect, and leaves them in the album", async () => {
  const s = await threeInAlbum();
  const { cleo: person, folderId } = s;
  const other = phone(s.anna.deps.hub, { deviceName: "Iris" });
  await other.store.ready();
  await other.store.ask({ code: s.inviteCode, owner: identityOf(s.anna) });
  const requests = async () => (await s.anna.store.requests()).requests;
  await until(async () => (await requests()).length === 1);
  const [{ requesterKey = "" } = {}] = await requests();
  // Off before the answer.
  setFakeNodeConnected({ hub: s.anna.deps.hub, node: other.deps.node, connected: false });
  expect((await s.anna.store.respond(folderId, requesterKey, true, "member"))[0]).toBeNull();
  const anna = await startedKnowing(s.anna, { person, computer: other, isListed: true });
  const people = () => Object.values(savedAlbum(anna, { folderId }).holders ?? {});
  expect(people()).toEqual(expect.arrayContaining([person, other].map(identityOf)));

  anna.deps.isBlocked = (each) => each === identityOf(person);
  anna.store.blocksChanged();
  await settled();
  // Nobody can tell yet whether it took up the yes unheard.
  const mac = identityOf(other);
  expect(people()).toContain(mac);
  await other.store.close();
  setFakeNodeConnected({ hub: s.anna.deps.hub, node: other.deps.node, connected: true });
  const back = createPhotoStore(restarted(other.deps));
  await back.ready();
  await until(() => !people().includes(mac));
  await settled();
  expect((await back.folders()).folders).toEqual([]);
  await back.close();
  expect(people()).toContain(identityOf(person));
  expect(savedAlbum(anna, { folderId }).notes?.[identityOf(person)]?.state).toBe("in");
  await Promise.all([anna, s.nils, person].map(({ store }) => store.close()));
}, 60_000);
