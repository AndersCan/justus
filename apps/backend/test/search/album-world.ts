/**
 * Ada's album on three real photo stores in memory, driven by what people do.
 * Ada is the Admin, Dora is always in the album, and Ben comes and goes.
 * `whoIsWrong` asks each phone's own serving rule, the one its network runs.
 */
import { join } from "node:path";
import { DRIVE_PATH_MEMBERS } from "../../src/membership/join.ts";
import { createPhotoStore, type PhotoStore } from "../../src/photo-store.ts";
import type { Drive, DriveStore } from "../../src/ports/drive-store.ts";
import type { MayServe, PeerEvent, PeerNetwork } from "../../src/ports/peer-network.ts";
import {
  FakeLoopbackServer,
  type FakeStoreDeps,
  fakeStoreDeps,
  joinAsMember,
  restarted,
} from "../fakes/fake-store-deps.ts";
import {
  addFakeNode,
  createFakeHub,
  type FakeHub,
  setFakeNodeConnected,
} from "../fakes/fake-world.ts";
import { albumKeysIn } from "../p2p-scenarios.ts";

export const PEOPLE = ["ada", "ben", "dora"] as const;
export type Person = (typeof PEOPLE)[number];

export const STEPS = [
  "benAsks",
  "adaAccepts",
  "adaRemovesBen",
  "adaTurnsLinksOff",
  "benLeaves",
  "adaDeletes",
  "adaDeletesAndGoes",
  "adaPower",
  "benPower",
  "doraPower",
] as const;
type PlainStep = (typeof STEPS)[number];
/** The app is killed after so many writes of the step, and started again. */
const KILLED = ["adaAccepts", "adaRemovesBen", "benLeaves", "adaHearsBenLeave"] as const;
type KilledStep = { killed: (typeof KILLED)[number]; writes: number };
export type Step = PlainStep | KilledStep;

/** More writes than any of the steps does. */
const MOST_WRITES = 12;
export const KILLED_STEPS: readonly KilledStep[] = KILLED.flatMap((killed) =>
  Array.from({ length: MOST_WRITES }, (_, index) => ({ killed, writes: index + 1 })),
);

export function nameOf(step: Step): string {
  return typeof step === "string" ? step : `${step.killed} (killed after write ${step.writes})`;
}

/** What people did last about Ben: the only thing the rules compare the phones with. */
type Standing = "stranger" | "asked" | "in" | "removed" | "left";

/** How many writes still reach the phone's storage; undefined for all. */
interface Disk {
  left: number | undefined;
}

interface Phone {
  disk: Disk;
  deps: FakeStoreDeps;
  store: PhotoStore;
  isOn: boolean;
  hearsOutNotes: boolean;
  /** This drive never says whose it is here. */
  unnamedDrive?: string;
  /** The serving rule of before the last start: the phone answers by its own once the store has started its network. */
  oldRule?: MayServe;
}

export interface AlbumWorld {
  phones: Record<Person, Phone>;
  folderId: string;
  shareKey: string;
  /** The drives of the album Ben made himself, when there is one. */
  bensOwnAlbum: ReadonlySet<string>;
  standing: Standing;
  /** Phones that were on together with Ada since Ben's standing last changed. */
  hasHeard: Set<Person>;
  /** Ada's phone has not yet looked whose each listed drive is. It cannot name Ben's, and takes that off the lists then. */
  isLookAhead: boolean;
  /** Once Ada deleted the album: who was in it then, and who should know of it by now. */
  deleted?: { members: Person[]; hasHeard: Set<Person> };
}

/** Somebody who never had anything to do with the album. */
const OUTSIDER = "ee".repeat(32);
const DEVICE = "/device.json";
const DAY_MS = 86_400_000;
/** Longer than the store waits before it reads changed lists (400 ms) and looks at its answers again (300 ms). */
const QUIET_MS = 900;
const PATIENCE_MS = 6_000;

function write(disk: Disk): void {
  if (disk.left === undefined) return;
  if (disk.left === 0) throw new Error("the app was killed");
  disk.left -= 1;
}

/** Everything the phone saves goes through `disk`. */
function savingTo(deps: FakeStoreDeps, disk: Disk): FakeStoreDeps {
  const files: FakeStoreDeps["fs"] = Object.create(deps.fs);
  files.renameSync = (from: string, to: string) => {
    write(disk);
    deps.fs.renameSync(from, to);
  };
  deps.node.beforeWrite = () => write(disk);
  return { ...deps, fs: files };
}

/** The phone never gets an "out" note, as when nobody who has one is on: it must learn of a Remove from the lists. */
function withoutOutNotes(deps: FakeStoreDeps): FakeStoreDeps {
  const { network } = deps;
  const start = network.start.bind(network);
  network.start = (...[identityKey, onEvent, ...rest]: Parameters<PeerNetwork["start"]>) => {
    function hear(event: PeerEvent): void {
      const isOutNote = event.type === "answer" && isOut(event.value);
      if (!isOutNote) onEvent(event);
    }
    start(identityKey, hear, ...rest);
  };
  return deps;
}

function isOut(message: unknown): boolean {
  const { kind, note } = message as { kind?: string; note?: string };
  return kind === "membershipNote" && JSON.parse(note ?? "{}").state === "out";
}

interface PhoneOptions {
  deviceName: string;
  hearsOutNotes: boolean;
}

function newPhone(hub: FakeHub, options: PhoneOptions): Phone {
  const { deviceName, hearsOutNotes } = options;
  const node = addFakeNode(hub);
  setFakeNodeConnected({ hub, node, connected: true });
  const made = fakeStoreDeps({ hub, node, deviceName, server: new FakeLoopbackServer() });
  const deps = hearsOutNotes ? made : withoutOutNotes(made);
  const disk: Disk = { left: undefined };
  const store = createPhotoStore(savingTo(deps, disk));
  return { disk, deps, store, isOn: true, hearsOutNotes };
}

function pause(ms: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

export interface WorldOptions {
  /** False for a Dora who only ever has the album's lists to go by. */
  doraHearsOutNotes: boolean;
  /** Ben is in the album from the start, which saves the steps that let him in. */
  isBenIn: boolean;
  /** Everybody is in an album of Ben's too, and his changed app lists the drives of Ada's album in it. */
  hasBensOwnAlbum?: boolean;
  /** Every phone was just updated from v0.6.0, which saved nothing about who stands where and who holds which drive. */
  isFromOldVersion?: boolean;
  /**
   * With `isFromOldVersion`: Ada's phone cannot read whose drive the one Ben had then is, as the file that says so
   * never came. It is off at first, so anything can happen before it looks.
   */
  isBenUnknown?: boolean;
}

/** The phone never reads whose drive `driveKey` is. */
function cannotName(driveKey: string, deps: FakeStoreDeps): FakeStoreDeps {
  const { drives } = deps;
  const open = drives.open.bind(drives);
  drives.open = async (...args: Parameters<DriveStore["open"]>) => {
    const opened = await open(...args);
    const [, drive] = opened;
    if (drive?.key !== driveKey) return opened;
    const { readSmall, readBytes, wholeHere } = drive;
    drive.wholeHere = (...asked: Parameters<Drive["wholeHere"]>) => {
      return asked[0] === DEVICE ? Promise.resolve("notHere") : wholeHere.call(drive, ...asked);
    };
    drive.readSmall = (...asked: Parameters<Drive["readSmall"]>) => {
      return asked[0] === DEVICE ? Promise.resolve(undefined) : readSmall.call(drive, ...asked);
    };
    drive.readBytes = (...asked: Parameters<Drive["readBytes"]>) => {
      return asked[0] === DEVICE ? Promise.resolve(undefined) : readBytes.call(drive, ...asked);
    };
    return opened;
  };
  return deps;
}

function forgetWhatIsNew(phone: Phone): void {
  const file = join(phone.deps.storageDir, "justus.json");
  const saved: { folders: SavedAlbum[] } = JSON.parse(savedText(phone));
  const folders = saved.folders.map((album) => {
    const { standings: _standings, notes: _notes, holders: _holders, ...others } = album;
    const { areHoldersKnown: _known, ...old } = others;
    return old;
  });
  phone.deps.fs.writeFileSync(file, JSON.stringify({ ...saved, folders }));
}

/** The drives any phone holds. */
function allDrives(phones: AlbumWorld["phones"]): Set<string> {
  return new Set(PEOPLE.flatMap((person) => [...phones[person].deps.node.replicas.keys()]));
}

/** Resolves to the drives of the new album. */
async function makeBensOwnAlbum(phones: AlbumWorld["phones"]): Promise<Set<string>> {
  const before = allDrives(phones);
  const { ada, ben, dora } = phones;
  const [failed, created] = await ben.store.createFolder("Bait");
  if (failed) throw new Error(failed.message);
  const { id, shareKey } = created.folder;
  await joinAsMember(ben.store, id, ada.store, shareKey);
  await joinAsMember(ben.store, id, dora.store, shareKey);
  const others = [...allDrives(phones)].filter((key) => !before.has(key));
  const [hex = ""] = albumKeysIn(savedText(ben), { driveKey: shareKey });
  const [error, drive] = await ben.deps.drives.open(shareKey, {
    timeoutMs: 1_000,
    albumKey: new Uint8Array(Buffer.from(hex, "hex")),
  });
  if (error) throw error;
  const list = JSON.parse(String(await drive.readSmall(DRIVE_PATH_MEMBERS, 100_000)));
  // A key says the same in upper case.
  const named = [...before].flatMap((key) => [key, key.toUpperCase()]);
  for (const key of named) {
    list.members[key] = { key, name: "Bait", addedAt: Date.now(), color: 9 };
  }
  await drive.put(DRIVE_PATH_MEMBERS, Buffer.from(JSON.stringify(list)));
  return new Set(others);
}

export async function openAlbumWorld(options: WorldOptions): Promise<AlbumWorld> {
  const hub = createFakeHub();
  const phones = {
    ada: newPhone(hub, { deviceName: "Ada", hearsOutNotes: true }),
    ben: newPhone(hub, { deviceName: "Ben", hearsOutNotes: true }),
    dora: newPhone(hub, { deviceName: "Dora", hearsOutNotes: options.doraHearsOutNotes }),
  };
  await Promise.all(PEOPLE.map((person) => phones[person].store.ready()));
  const [failed, created] = await phones.ada.store.createFolder("Trip");
  if (failed) throw new Error(failed.message);
  const { id, shareKey } = created.folder;
  await phones.ada.store.addBytes("a.jpg", new Uint8Array([1, 2, 3]), id);
  await joinAsMember(phones.ada.store, id, phones.dora.store, shareKey);
  if (options.isBenIn) await joinAsMember(phones.ada.store, id, phones.ben.store, shareKey);
  const bensOwnAlbum = options.hasBensOwnAlbum ? await makeBensOwnAlbum(phones) : new Set<string>();
  await pause(QUIET_MS);
  const standing = options.isBenIn ? "in" : "stranger";
  const hasHeard = new Set(PEOPLE);
  const isLookAhead = options.isBenUnknown === true;
  const album = { folderId: id, shareKey, bensOwnAlbum };
  const world: AlbumWorld = { phones, ...album, standing, hasHeard, isLookAhead };
  if (options.isFromOldVersion) {
    const bensKey = options.isBenUnknown ? await bensMemberKey(world) : undefined;
    await Promise.all(PEOPLE.map((person) => switchPower(world, person)));
    for (const person of PEOPLE) forgetWhatIsNew(world.phones[person]);
    if (bensKey !== undefined) phones.ada.unnamedDrive = bensKey;
    const updated = PEOPLE.filter((person) => person !== "ada" || !isLookAhead);
    await Promise.all(updated.map((person) => switchPower(world, person)));
    await pause(QUIET_MS);
  }
  return world;
}

export async function closeAlbumWorld(world: AlbumWorld): Promise<void> {
  const on = PEOPLE.map((person) => world.phones[person]).filter(({ isOn }) => isOn);
  await Promise.all(on.map(({ store }) => store.close()));
}

function identityOf(world: AlbumWorld, person: Person): string {
  return world.phones[person].deps.node.ownKeys.get("") ?? "";
}

function personOf(world: AlbumWorld, identity: string): string {
  const lower = identity.toLowerCase();
  return PEOPLE.find((person) => identityOf(world, person) === lower) ?? "?";
}

/** The album's drives that `server` holds, without identity drives and what Ben made himself. */
function albumDrives(world: AlbumWorld, server: Person): string[] {
  const identities = new Set(PEOPLE.map((person) => identityOf(world, person)));
  const bens = new Set(world.phones.ben.deps.node.ownKeys.values());
  const held = [...world.phones[server].deps.node.replicas.keys()];
  return held.filter((key) => {
    return !identities.has(key) && !bens.has(key) && !world.bensOwnAlbum.has(key);
  });
}

interface AskOptions {
  server: Person;
  peer: Person;
  drive: string;
}

function isServed(world: AlbumWorld, options: AskOptions): boolean {
  const { server, peer, drive } = options;
  return isGiven(world, { server, identity: identityOf(world, peer), drive });
}

interface GivenOptions {
  server: Person;
  /** Undefined for a phone that did not prove who it is. */
  identity: string | undefined;
  drive: string;
}

/** False while the phone starts: it is connected to nobody before its network has a rule. */
function isGiven(world: AlbumWorld, options: GivenOptions): boolean {
  const { server, identity, drive } = options;
  const { deps, oldRule } = world.phones[server];
  const { mayServe } = deps.node;
  if (mayServe === undefined || mayServe === oldRule) return false;
  return mayServe({ identity, discoveryKey: deps.drives.discoveryKeyOf(drive) });
}

function savedText(phone: Phone): string {
  return String(phone.deps.fs.readFileSync(join(phone.deps.storageDir, "justus.json"), "utf8"));
}

function isAsking(phone: Phone): boolean {
  const saved: { asks?: { status?: string }[] } = JSON.parse(savedText(phone));
  return (saved.asks ?? []).some(({ status }) => status === "waiting");
}

/** Phones that give a drive to somebody nobody ever let in. No phone may, at any moment. */
function givesOutsiders(world: AlbumWorld): string[] {
  const identities = new Set(PEOPLE.map((person) => identityOf(world, person)));
  return PEOPLE.filter((server) => world.phones[server].isOn).flatMap((server) => {
    const phone = world.phones[server];
    // Whoever is Admin when an ask arrives reads its drive, so everybody who proves who they are gets it.
    const asked = isAsking(phone) ? new Set(phone.deps.node.ownKeys.values()) : new Set<string>();
    const drives = [...phone.deps.node.replicas.keys()].filter((key) => !identities.has(key));
    return [OUTSIDER, undefined].flatMap((identity) => {
      const isGivenAway = drives.some((drive) => {
        if (identity !== undefined && asked.has(drive)) return false;
        return isGiven(world, { server, identity, drive });
      });
      const who = identity === undefined ? "a phone without proof" : "a stranger";
      return isGivenAway ? [`${server} gives ${who} a drive, and ben is ${world.standing}`] : [];
    });
  });
}

/**
 * What a phone may not give somebody outside the album. One that put the deleted album away has the
 * delete note and the notes about phones left, and tells everybody it last knew to be in the album.
 */
function guardedDrives(world: AlbumWorld, server: Person): string[] {
  const drives = albumDrives(world, server);
  if (!world.deleted?.hasHeard.has(server)) return drives;
  const { replicas } = world.phones[server].deps.node;
  return drives.filter((drive) => {
    const paths = [...(replicas.get(drive)?.files.keys() ?? [])];
    return paths.some((path) => path.startsWith("/photos/") || path.startsWith("/thumbs/"));
  });
}

/** Phones that give Ben a drive of the album although they know he is not in it. */
function givesTooMuch(world: AlbumWorld, knowing: ReadonlySet<Person>): string[] {
  if (world.standing === "in") return [];
  const servers: Person[] = ["ada", "dora"];
  return servers
    .filter((server) => world.phones[server].isOn && knowing.has(server))
    .filter((server) => {
      return guardedDrives(world, server).some((drive) => {
        return isServed(world, { server, peer: "ben", drive });
      });
    })
    .map((server) => `${server} gives ben the album, and ben is ${world.standing}`);
}

/** Phones that still show an album whose delete they should know of. */
async function showsDeleted(world: AlbumWorld): Promise<string[]> {
  const { deleted, phones } = world;
  const people = [...(deleted?.hasHeard ?? [])].filter((person) => phones[person].isOn);
  const wrong = await Promise.all(
    people.map(async (person) => {
      const { folders } = await phones[person].store.folders();
      const isShown = folders.some(({ notice, shareKey }) => {
        return shareKey === world.shareKey && notice?.kind !== "removed";
      });
      return isShown ? [`${person} never hears that ada deleted the album`] : [];
    }),
  );
  return wrong.flat();
}

/** Phones that refuse the album to somebody who is in it, once everybody concerned was on with Ada. */
function givesTooLittle(world: AlbumWorld): string[] {
  const { phones, standing, hasHeard, shareKey } = world;
  if (world.deleted) return [];
  const members = PEOPLE.filter((person) => person !== "ben" || standing === "in");
  const ready = members.filter((person) => phones[person].isOn && hasHeard.has(person));
  return ready.flatMap((server) => {
    if (!phones[server].deps.node.replicas.has(shareKey)) return [];
    return ready
      .filter((peer) => peer !== server && !isServed(world, { server, peer, drive: shareKey }))
      .map((peer) => `${server} refuses ${peer}, who is in the album`);
  });
}

/** Ben's phone still waiting for the Admin to see that he left, once both were on together. */
function waitsForever(world: AlbumWorld): string[] {
  const { phones, standing, hasHeard } = world;
  const { ada, ben } = phones;
  const areBothTold = ada.isOn && ben.isOn && hasHeard.has("ada") && hasHeard.has("ben");
  if (standing !== "left" || !areBothTold) return [];
  const { gone } = ben.store.debugState() as { gone: { kind: string }[] };
  const isWaiting = gone.some(({ kind }) => kind === "waitingForAdminToSeeYouLeft");
  return isWaiting ? ["ben still waits for ada to see that he left"] : [];
}

/** Ben let in, and his own phone going on to say that he was removed. */
async function isKeptOut(world: AlbumWorld): Promise<string[]> {
  const { phones, standing, hasHeard, deleted } = world;
  const shouldKnow = phones.ben.isOn && hasHeard.has("ben") && !deleted;
  if (standing !== "in" || !shouldKnow || (await bensAlbum(world)) !== undefined) return [];
  return ["ben is in the album, and his phone does not show it"];
}

async function hasRequest(world: AlbumWorld): Promise<string | undefined> {
  const { requests } = await world.phones.ada.store.requests();
  return requests.find((one) => one.requesterIdentity === identityOf(world, "ben"))?.requesterKey;
}

async function bensAlbum(world: AlbumWorld): Promise<string | undefined> {
  const { folders } = await world.phones.ben.store.folders();
  return folders.find(({ notice, shareKey }) => {
    return shareKey === world.shareKey && notice?.kind !== "removed";
  })?.id;
}

/** Ben's drive as the Admin lists it. */
async function bensMemberKey(world: AlbumWorld): Promise<string | undefined> {
  const keys = new Set(world.phones.ben.deps.node.ownKeys.values());
  const { members } = await world.phones.ada.store.status();
  return members.find(({ key }: { key: string }) => keys.has(key))?.key;
}

async function switchPower(world: AlbumWorld, person: Person): Promise<void> {
  const phone = world.phones[person];
  const { hub, node } = phone.deps;
  if (phone.isOn) {
    await phone.store.close();
    setFakeNodeConnected({ hub, node, connected: false });
    phone.isOn = false;
    return;
  }
  setFakeNodeConnected({ hub, node, connected: true });
  const { hearsOutNotes, unnamedDrive } = phone;
  const again = hearsOutNotes ? restarted(phone.deps) : withoutOutNotes(restarted(phone.deps));
  const deps = unnamedDrive === undefined ? again : cannotName(unnamedDrive, again);
  const oldRule = node.mayServe;
  const disk: Disk = { left: undefined };
  const store = createPhotoStore(savingTo(deps, disk));
  world.phones[person] = { disk, deps, store, isOn: true, hearsOutNotes, unnamedDrive, oldRule };
  await world.phones[person].store.ready();
}

async function askAgain(world: AlbumWorld): Promise<void> {
  const { ada, ben } = world.phones;
  const linkEnd = Date.now() + DAY_MS;
  await ada.store.saveInviteLink(world.folderId, linkEnd);
  const { folders } = await ada.store.folders();
  const code = folders.find(({ id }) => id === world.folderId)?.invite?.code ?? "";
  await ben.store.ask({ code, owner: identityOf(world, "ada"), linkEnd });
  if (world.standing === "stranger") world.standing = "asked";
}

function changeStanding(world: AlbumWorld, options: { to: Standing; by: Person }): void {
  world.standing = options.to;
  world.hasHeard = new Set([options.by]);
}

/** Ben leaves, and Ada's app is killed while it deals with that. */
async function hearLeaveKilled(world: AlbumWorld, step: KilledStep): Promise<boolean> {
  const { ada, ben } = world.phones;
  if (!ada.isOn || !ben.isOn) return false;
  ada.disk.left = step.writes;
  if (!(await act(world, "benLeaves"))) {
    ada.disk.left = undefined;
    return false;
  }
  await pause(QUIET_MS);
  if (ada.disk.left > 0) return false;
  await switchPower(world, "ada");
  await switchPower(world, "ada");
  return true;
}

/** Does the step on a phone that is killed on the way; what the phone says after its next start is what counts. */
async function actKilled(world: AlbumWorld, step: KilledStep): Promise<boolean> {
  if (step.killed === "adaHearsBenLeave") return hearLeaveKilled(world, step);
  const person = step.killed === "benLeaves" ? "ben" : "ada";
  const { standing, hasHeard } = world;
  const { disk } = world.phones[person];
  disk.left = step.writes;
  const isDone = await act(world, step.killed).catch(() => true);
  if (!isDone && disk.left === step.writes) {
    disk.left = undefined;
    return false;
  }
  // Fewer writes than that: the plain step covers it.
  if (disk.left > 0) return false;
  await switchPower(world, person);
  await switchPower(world, person);
  await pause(QUIET_MS);
  const isIn =
    person === "ben"
      ? (await bensAlbum(world)) !== undefined
      : (await bensMemberKey(world)) !== undefined;
  const after = step.killed === "adaRemovesBen" ? "removed" : "left";
  world.hasHeard = hasHeard;
  world.standing = standing;
  const now = isIn ? "in" : step.killed === "adaAccepts" ? standing : after;
  if (now !== standing) changeStanding(world, { to: now, by: person });
  return true;
}

/** The first of `people` whose phone puts the deleted album away, looked at so often that nothing else is done by then. */
async function firstToHear(world: AlbumWorld, people: Person[]): Promise<Person | undefined> {
  const end = Date.now() + PATIENCE_MS;
  while (Date.now() < end) {
    for (const person of people) {
      const { isOn, store } = world.phones[person];
      if (isOn && (await store.folders()).deleted.length > 0) return person;
    }
    await pause(1);
  }
  return undefined;
}

/** Does `step`; false when nobody could do that now. */
async function act(world: AlbumWorld, step: PlainStep): Promise<boolean> {
  const { ada, ben } = world.phones;
  switch (step) {
    case "benAsks": {
      const isOpen = ada.isOn && !world.deleted && world.standing !== "in";
      if (!isOpen || !ben.isOn) return false;
      if ((await hasRequest(world)) !== undefined) return false;
      await askAgain(world);
      return true;
    }
    case "adaAccepts": {
      const isOpen = ada.isOn && !world.deleted && world.standing !== "in";
      const key = isOpen ? await hasRequest(world) : undefined;
      if (key === undefined) return false;
      const [failed] = await ada.store.respond(world.folderId, key, true, "member");
      if (failed) return false;
      changeStanding(world, { to: "in", by: "ada" });
      return true;
    }
    case "adaRemovesBen": {
      const isOpen = ada.isOn && !world.deleted && world.standing === "in";
      const key = isOpen ? await bensMemberKey(world) : undefined;
      if (key === undefined) return false;
      const [failed] = await ada.store.removeMember(world.folderId, key);
      if (failed) return false;
      changeStanding(world, { to: "removed", by: "ada" });
      return true;
    }
    case "adaTurnsLinksOff": {
      if (!ada.isOn || world.deleted) return false;
      const [failed] = await ada.store.turnOffInvite(world.folderId);
      return !failed;
    }
    case "benLeaves": {
      const id = ben.isOn && world.standing === "in" ? await bensAlbum(world) : undefined;
      if (id === undefined) return false;
      const [failed] = await ben.store.leaveAlbum(id);
      if (failed) return false;
      changeStanding(world, { to: "left", by: "ben" });
      return true;
    }
    case "adaDeletes": {
      if (world.deleted || !ada.isOn) return false;
      const [failed] = await ada.store.deleteAlbum(world.folderId);
      if (failed) return false;
      const isBenIn = world.standing === "in" && world.hasHeard.has("ben");
      const members: Person[] = isBenIn ? ["ben", "dora"] : ["dora"];
      world.deleted = { members, hasHeard: new Set(["ada"]) };
      return true;
    }
    case "adaDeletesAndGoes": {
      const others: Person[] = ["ben", "dora"];
      const isAnybodyOn = others.some((person) => world.phones[person].isOn);
      if (!isAnybodyOn || !(await act(world, "adaDeletes"))) return false;
      const { hasHeard, members } = world.deleted ?? { hasHeard: new Set<Person>(), members: [] };
      const first = await firstToHear(world, members);
      if (first === undefined) return false;
      hasHeard.add(first);
      await switchPower(world, "ada");
      return true;
    }
    case "adaPower":
      await switchPower(world, "ada");
      return true;
    case "benPower":
      await switchPower(world, "ben");
      return true;
    case "doraPower":
      await switchPower(world, "dora");
      return true;
    default:
      return step satisfies never;
  }
}

/** The news of a delete goes from any phone that has it, to everybody who was in the album. */
function noteWhoHearsOfDelete(world: AlbumWorld): void {
  const { deleted, phones } = world;
  if (!deleted) return;
  const isKnownHere = [...deleted.hasHeard].some((person) => phones[person].isOn);
  if (!isKnownHere) return;
  for (const person of deleted.members) if (phones[person].isOn) deleted.hasHeard.add(person);
}

function noteWhoHears(world: AlbumWorld): void {
  const { phones, hasHeard } = world;
  if (!phones.ada.isOn) return;
  const hasNews = hasHeard.has("ada") || (hasHeard.has("ben") && phones.ben.isOn);
  if (!hasNews) return;
  for (const person of PEOPLE) if (phones[person].isOn) hasHeard.add(person);
}

/** Ada's phone took the drive it cannot name off the lists: Ben is out, if he did not leave before. */
async function noteLook(world: AlbumWorld): Promise<void> {
  const { ada } = world.phones;
  if (!world.isLookAhead || !ada.isOn) return;
  const { folders }: { folders: SavedAlbum[] } = JSON.parse(savedText(ada));
  if (!folders.some(({ areHoldersKnown }) => areHoldersKnown)) return;
  world.isLookAhead = false;
  if (world.standing !== "in" || (await bensMemberKey(world)) !== undefined) return;
  changeStanding(world, { to: "removed", by: "ada" });
  noteWhoHears(world);
}

async function wrongNow(world: AlbumWorld): Promise<string[]> {
  await noteLook(world);
  return [
    ...(await showsDeleted(world)),
    ...givesOutsiders(world),
    ...givesTooMuch(world, world.hasHeard),
    ...givesTooLittle(world),
    ...waitsForever(world),
    ...(await isKeptOut(world)),
  ];
}

export type StepResult = { isPossible: false } | { isPossible: true; wrong: string[] };

/**
 * Does `step` and reports what is wrong. A phone that already knew is held to
 * the rule at every moment, also while it starts; the others once all is quiet.
 */
export async function doStep(world: AlbumWorld, step: Step): Promise<StepResult> {
  const before = world.standing;
  const knewBefore = new Set(world.hasHeard);
  let early: string[] = [];
  const watch = setInterval(() => {
    if (early.length > 0) return;
    early = givesOutsiders(world);
    // A phone killed on the way may finish the step or not: what counts is where it ends.
    if (typeof step === "string" && world.standing === before)
      early.push(...givesTooMuch(world, knewBefore));
  }, 5);
  try {
    const isPossible = typeof step === "string" ? act(world, step) : actKilled(world, step);
    if (!(await isPossible)) return { isPossible: false };
    noteWhoHears(world);
    noteWhoHearsOfDelete(world);
    await pause(QUIET_MS);
    const end = Date.now() + PATIENCE_MS;
    let wrong = await wrongNow(world);
    while (wrong.length > 0 && Date.now() < end) {
      await pause(100);
      wrong = await wrongNow(world);
    }
    const passing = early.map((text) => `${text} (for a moment)`);
    return { isPossible: true, wrong: wrong.length > 0 ? wrong : passing };
  } finally {
    clearInterval(watch);
  }
}

interface SavedAlbum {
  areHoldersKnown?: true;
  role?: string;
  notice?: { kind?: string };
  notes?: Record<string, { state: string }>;
  holders?: Record<string, string>;
  removals?: Record<string, unknown>;
  answers?: Record<string, string>;
  outOwed?: string[];
  standings?: Record<string, { name: string; counter: number; wasListed: boolean }>;
}

function sorted(parts: string[]): string {
  return parts.toSorted().join();
}

function describeAlbum(world: AlbumWorld, album: SavedAlbum): unknown {
  function name(identity: string): string {
    return personOf(world, identity);
  }
  return [
    album.role,
    album.areHoldersKnown,
    album.notice?.kind,
    sorted(Object.entries(album.notes ?? {}).map(([who, { state }]) => `${name(who)}:${state}`)),
    sorted(Object.values(album.holders ?? {}).map(name)),
    sorted(Object.keys(album.removals ?? {}).map(name)),
    sorted(Object.entries(album.answers ?? {}).map(([who, answer]) => `${name(who)}:${answer}`)),
    sorted((album.outOwed ?? []).map(name)),
    sorted(
      Object.entries(album.standings ?? {}).map(([who, one]) => {
        return `${name(who)}:${one.name}:${one.wasListed}`;
      }),
    ),
  ];
}

/** The world as one text, equal for two orders of steps that end in the same place. */
export function placeOf(world: AlbumWorld): string {
  const phones = PEOPLE.map((person) => {
    const { isOn } = world.phones[person];
    const text = savedText(world.phones[person]);
    const saved: { folders?: SavedAlbum[]; gone?: unknown[]; asks?: { status?: string }[] } =
      JSON.parse(text);
    const albums = (saved.folders ?? []).map((album) => describeAlbum(world, album));
    const asks = sorted((saved.asks ?? []).map(({ status }) => status ?? ""));
    return [isOn, albums, saved.gone?.length ?? 0, asks];
  });
  const deleted = world.deleted
    ? [sorted(world.deleted.members), sorted([...world.deleted.hasHeard])]
    : [];
  return JSON.stringify([world.standing, sorted([...world.hasHeard]), deleted, phones]);
}
