/** Phones for tests that decide what one of them can read, and that change what it saved. */
import { join } from "node:path";
import { expect } from "vite-plus/test";
import { createPhotoStore, type PhotoStore } from "../../src/photo-store.ts";
import type { Drive, DriveStore } from "../../src/ports/drive-store.ts";
import {
  FakeLoopbackServer,
  type FakeStoreDeps,
  fakeStoreDeps,
  joinAsMember,
  restarted,
} from "./fake-store-deps.ts";
import { type LateFiles, makeLate } from "./late-files.ts";
import type { PeerEvent, PeerNetwork } from "../../src/ports/peer-network.ts";
import { addFakeNode, createFakeHub, type FakeNode, setFakeNodeConnected } from "./fake-world.ts";

const DEVICE = "/device.json";
const DAY_MS = 86_400_000;

type Hub = ReturnType<typeof createFakeHub>;

export interface Phone {
  hub: Hub;
  node: FakeNode;
  deps: FakeStoreDeps;
  store: PhotoStore;
}

export interface Reach {
  /** The files that say whose drive it is can be read. */
  devices: boolean;
  /** These files are not on the phone yet: they read as missing. */
  unread?: Set<string>;
  /** What these files said before, while the change to them is not on the phone yet. */
  old?: Map<string, string>;
  /** These read as missing one time: each arrives right after. */
  unreadOnce?: Set<string>;
  /** Of this drive, the file that says whose it is did not come. */
  hidden?: string;
  /** Files whose read fails, on every drive, as with a disk that does not answer. */
  broken?: Set<string>;
  /** These drives have no file that says whose they are. */
  unnamed?: Set<string>;
  /** A drive whose file somebody else signed: what a changed app can put there. */
  signedFor?: { driveKey: string; text: string };
  /** No note about anybody arrives from other phones. */
  isWithoutNotes?: boolean;
  /** Notes from other phones arrive once this is done. */
  notesAfter?: Promise<void>;
  /** These files come late, and a read without a limit waits for them. */
  late?: LateFiles;
  /** The phone cannot sign notes now. */
  isUnsigned?: boolean;
  /** Runs before this phone's own drive opens, with its namespace. */
  beforeOwnOpen?: (namespace: string | undefined) => Promise<void>;
  /** Runs before this phone opens a drive of somebody else, with its key. */
  beforeOpen?: (key: string) => Promise<void>;
  /** Runs before this phone lets go of a drive, with its key. */
  beforeRelease?: (key: string) => Promise<void>;
  /** Runs before this phone purges a drive, with its key. */
  beforePurge?: (key: string) => Promise<void>;
  /** Runs before this phone lists the drives of an album, with the album key. */
  beforeScan?: (albumKey: Uint8Array) => Promise<void>;
  /** This phone cannot read the key of its own drives. */
  noOwnKey?: boolean;
  /** The first check of what this phone's identity drive holds fails, and the next one does not: its albums open twice. */
  identityFailsOnce?: boolean;
  /** What another phone has now arrives on this one only once this is done. */
  updateAfter?: Promise<void>;
  /** Runs before a file of a drive this phone opened is read. */
  beforeRead?: (path: string) => Promise<void>;
  /** Runs before this phone writes a file of an album. */
  beforeWrite?: (path: string) => Promise<void>;
  /** Each file waits for this before it is copied to another drive. One that never ends is an app killed meanwhile. */
  beforeCopy?: (path: string) => Promise<void>;
}

/** The parts of a saved album these tests change. */
export interface SavedAlbum {
  areHoldersKnown?: true;
  id?: string;
  shareKey?: string;
  lifecycle?: string;
  answers?: Record<string, string>;
  holders?: Record<string, string>;
  notes?: Record<string, { state: string; counter?: number }>;
  standings?: Record<
    string,
    { name: string; counter: number; seat?: { key: string; role: string } }
  >;
  invite?: { code: string; owner?: string };
  removals?: Record<string, unknown>;
  unknownRemovals?: Record<string, { name: string; at: number }>;
  moveOwed?: string[];
  outOwed?: string[];
  unsureYeses?: string[];
  movingUnknown?: Record<string, unknown>;
  retiredInvites?: string[];
}

export function phone(hub: Hub, deviceName: string): Phone {
  const node = addFakeNode(hub);
  setFakeNodeConnected({ hub, node, connected: true });
  const deps = fakeStoreDeps({ hub, node, deviceName, server: new FakeLoopbackServer() });
  return { hub, node, deps, store: createPhotoStore(deps) };
}

export async function turnOff({ hub, node, store }: Phone): Promise<void> {
  await store.close();
  setFakeNodeConnected({ hub, node, connected: false });
}

export async function turnOn({ hub, node, deps }: Phone, reach: Reach): Promise<Phone> {
  setFakeNodeConnected({ hub, node, connected: true });
  const again = restarted(deps);
  limitTo(reach, again);
  const store = createPhotoStore(again);
  await store.ready();
  return { hub, node, deps: again, store };
}

/** Without `devices`, no drive says whose it is, as when the only phone with that file is off. */
function limitTo(reach: Reach, deps: FakeStoreDeps): void {
  if (reach.late) makeLate(deps, reach.late);
  const sign = deps.drives.signAsIdentity.bind(deps.drives);
  deps.drives.signAsIdentity = async (message: Uint8Array) =>
    reach.isUnsigned ? [new Error("cannot sign now"), null] : sign(message);
  const start = deps.network.start.bind(deps.network);
  deps.network.start = (...[identityKey, onEvent, ...rest]: Parameters<PeerNetwork["start"]>) => {
    function hear(event: PeerEvent): void {
      const isNote = event.type === "answer" && kindOf(event.value) === "membershipNote";
      if (isNote && reach.isWithoutNotes) return;
      if (isNote && reach.notesAfter) void reach.notesAfter.then(() => onEvent(event));
      else onEvent(event);
    }
    start(identityKey, hear, ...rest);
  };
  const release = deps.drives.release.bind(deps.drives);
  deps.drives.release = async (drive: Drive) => {
    await reach.beforeRelease?.(drive.key);
    await release(drive);
  };
  if (reach.noOwnKey) {
    deps.drives.keyOf = () => Promise.reject(new Error("no own key"));
  }
  const drivesUnder = deps.drives.drivesUnder.bind(deps.drives);
  deps.drives.drivesUnder = async (...args: Parameters<DriveStore["drivesUnder"]>) => {
    await reach.beforeScan?.(args[0]);
    return drivesUnder(...args);
  };
  const purge = deps.drives.purge.bind(deps.drives);
  deps.drives.purge = async (...args: Parameters<DriveStore["purge"]>) => {
    await reach.beforePurge?.(args[0]);
    await purge(...args);
  };
  const openOwn = deps.drives.openOwn.bind(deps.drives);
  deps.drives.openOwn = async (...args: Parameters<DriveStore["openOwn"]>) => {
    await reach.beforeOwnOpen?.(args[0]);
    const drive = await openOwn(...args);
    breakReads(drive, reach);
    if (reach.identityFailsOnce && args[0] === undefined) failFirstCheck(drive);
    const copyTo = drive.copyTo.bind(drive);
    drive.copyTo = async (...asked: Parameters<Drive["copyTo"]>) => {
      const [path] = asked;
      await reach.beforeCopy?.(path);
      return copyTo(...asked);
    };
    return drive;
  };
  const openDrive = deps.drives.open.bind(deps.drives);
  deps.drives.open = async (...args: Parameters<DriveStore["open"]>) => {
    await reach.beforeOpen?.(args[0]);
    const opened = await openDrive(...args);
    const [, drive] = opened;
    if (drive) {
      breakReads(drive, reach);
      function isHidden(path: string): boolean {
        if (reach.unread?.has(path) || reach.unreadOnce?.delete(path)) return true;
        const isUnnamed = reach.hidden === drive.key || reach.unnamed?.has(drive.key);
        return path === DEVICE && (!reach.devices || isUnnamed === true);
      }
      const put = drive.put.bind(drive);
      drive.put = async (...asked: Parameters<Drive["put"]>) => {
        await reach.beforeWrite?.(asked[0]);
        return put(...asked);
      };
      const updateFrom = drive.updateFrom.bind(drive);
      drive.updateFrom = async (...asked: Parameters<Drive["updateFrom"]>) => {
        await reach.updateAfter;
        return updateFrom(...asked);
      };
      const readSmall = drive.readSmall.bind(drive);
      const readBytes = drive.readBytes.bind(drive);
      drive.readSmall = async (...asked: Parameters<Drive["readSmall"]>) => {
        const [path] = asked;
        await reach.beforeRead?.(path);
        // This phone knows all of the drive, and there is no such file.
        if (path === DEVICE && reach.unnamed?.has(drive.key)) return undefined;
        const isHere = !isHidden(path);
        const oldText = isHere ? reach.old?.get(path) : undefined;
        const isNewest = isHere && oldText === undefined;
        const [, , options] = asked;
        if (!isNewest && options?.older === false) throw notHere(path);
        if (!isNewest) return oldText;
        const { signedFor } = reach;
        if (path === DEVICE && signedFor && signedFor.driveKey === drive.key) return signedFor.text;
        return readSmall(...asked);
      };
      drive.readBytes = async (...asked: Parameters<Drive["readBytes"]>) => {
        const [path] = asked;
        if (isHidden(path)) return undefined;
        const oldText = reach.old?.get(path);
        return oldText === undefined ? readBytes(...asked) : Buffer.from(oldText);
      };
    }
    return opened;
  };
}

function breakReads(drive: Drive, options: Pick<Reach, "broken">): void {
  const readSmall = drive.readSmall.bind(drive);
  drive.readSmall = async (...asked: Parameters<Drive["readSmall"]>) => {
    if (options.broken?.has(asked[0])) throw new Error("the disk does not answer");
    return readSmall(...asked);
  };
}

/** One check lists the drive two times: for an old album, whose failure is only logged, and for files left on it. */
function failFirstCheck(drive: Drive): void {
  const list = drive.list.bind(drive);
  let failuresLeft = 2;
  drive.list = (...asked: Parameters<Drive["list"]>) => {
    if (failuresLeft === 0) return list(...asked);
    failuresLeft -= 1;
    throw new Error("the disk does not answer");
  };
}

function notHere(path: string): Error {
  return Object.assign(new Error(`${path} is not here`), { code: "REQUEST_TIMEOUT" });
}

function kindOf(message: unknown): unknown {
  return (message as { kind?: unknown }).kind;
}

function stateFile(deps: FakeStoreDeps): string {
  return join(deps.storageDir, "justus.json");
}

export function savedAlbum(deps: FakeStoreDeps): SavedAlbum {
  return JSON.parse(String(deps.fs.readFileSync(stateFile(deps), "utf8"))).folders[0];
}

export function changeSaved(deps: FakeStoreDeps, change: (album: SavedAlbum) => SavedAlbum): void {
  const state = JSON.parse(String(deps.fs.readFileSync(stateFile(deps), "utf8")));
  state.folders[0] = change(state.folders[0]);
  deps.fs.writeFileSync(stateFile(deps), JSON.stringify(state));
}

interface CutShortOptions {
  shareKey: string;
}

/** The app stopped in the middle of leaving this album. */
export function cutLeaveShort(deps: FakeStoreDeps, options: CutShortOptions): void {
  const state = JSON.parse(String(deps.fs.readFileSync(stateFile(deps), "utf8")));
  for (const album of state.folders) {
    if (album.shareKey === options.shareKey) album.lifecycle = "leaving";
  }
  deps.fs.writeFileSync(stateFile(deps), JSON.stringify(state));
}

/** Dora is in Ada's album, and Ada accepted Eve while Eve's phone was off. Ada's and Dora's phones are off now. */
export async function eveAccepted() {
  const hub = createFakeHub();
  const [ada, dora, eve] = [phone(hub, "Ada"), phone(hub, "Dora"), phone(hub, "Eve")];
  await Promise.all([ada, dora, eve].map(({ store }) => store.ready()));
  const [failed, created] = await ada.store.createFolder("Trip");
  if (failed) throw new Error(failed.message);
  const { id, shareKey, invite } = created.folder;
  const doraKey = await joinAsMember(ada.store, id, dora.store, shareKey);
  const doraId = dora.store.identity() ?? "";
  const eveId = eve.store.identity() ?? "";
  await expect.poll(() => savedAlbum(ada.deps).holders?.[doraKey]).toBe(doraId);

  await eve.store.ask({ code: invite?.code ?? "", owner: ada.store.identity() ?? "" });
  const asks = async () => (await ada.store.requests()).requests;
  await expect.poll(async () => (await asks()).length, { timeout: 5_000 }).toBe(1);
  await turnOff(eve);
  const eveKey = (await asks())[0]?.requesterKey ?? "";
  expect((await ada.store.respond(id, eveKey, true, "reader"))[0]).toBeNull();
  await Promise.all([turnOff(ada), turnOff(dora)]);
  return { ada, dora, eve, id, doraKey, doraId, eveKey, eveId };
}

/** v0.6.0 saved no word about who stands where, signed nothing and did not keep whose drive is whose. */
export function fromOldVersion(album: SavedAlbum): SavedAlbum {
  const { areHoldersKnown: _known, standings: _standings, notes: _notes, ...others } = album;
  const { holders: _holders, ...old } = others;
  return old;
}

export async function doraInAdasAlbum() {
  const hub = createFakeHub();
  const [ada, dora] = [phone(hub, "Ada"), phone(hub, "Dora")];
  await Promise.all([ada.store.ready(), dora.store.ready()]);
  const [failed, created] = await ada.store.createFolder("Trip");
  if (failed) throw new Error(failed.message);
  const { id, shareKey } = created.folder;
  const doraKey = await joinAsMember(ada.store, id, dora.store, shareKey);
  return { hub, ada, dora, id, shareKey, doraKey, doraId: dora.store.identity() ?? "" };
}

interface AskOptions {
  /** Whose album it is. */
  admin: Phone;
  albumId: string;
}

/** The Admin makes a new link, and `asker` asks through it. */
export async function askThroughNewLink(asker: Phone, options: AskOptions): Promise<void> {
  const { admin, albumId } = options;
  const linkEnd = Date.now() + DAY_MS;
  expect((await admin.store.saveInviteLink(albumId, linkEnd))[0]).toBeNull();
  const code = (await admin.store.folders()).folders[0]?.invite?.code ?? "";
  await asker.store.ask({ code, owner: admin.store.identity() ?? "", linkEnd });
}

interface AcceptOptions {
  albumId: string;
  /** Collaborator when missing. */
  role?: "reader" | "member";
}

/** The Admin says yes to the one request there is. Resolves to the drive they asked with. */
export async function acceptAsk(admin: Phone, options: AcceptOptions): Promise<string> {
  const { albumId, role = "member" } = options;
  const asks = async () => (await admin.store.requests()).requests;
  await expect.poll(async () => (await asks()).length, { timeout: 8_000 }).toBe(1);
  const [request] = await asks();
  const { requesterKey = "", requesterIdentity } = request ?? {};
  const [error] = await admin.store.respond(albumId, requesterKey, true, role, {
    askedBy: requesterIdentity,
  });
  expect(error).toBeNull();
  return requesterKey;
}

export interface BlockOptions {
  identity: string;
}

/** Like the Block button: the page's list first, then the album store hears of it. */
export function block(admin: Phone, options: BlockOptions): void {
  admin.deps.isBlocked = (identity) => identity === options.identity;
  admin.store.blocksChanged();
}

export async function unblock(admin: Phone, options: BlockOptions): Promise<void> {
  await admin.store.blockEnding(options);
  admin.deps.isBlocked = () => false;
  admin.store.blocksChanged();
}

interface FileOnOptions {
  /** The key of the drive it is on. */
  drive: string;
  path: string;
}

/** The text of a file as this phone has it; empty without one. */
export function fileOn({ node }: Phone, options: FileOnOptions): string {
  const { drive, path } = options;
  return Buffer.from(node.replicas.get(drive)?.files.get(path)?.bytes ?? []).toString();
}

/** The album is open on the phone, and nothing says that they were removed. */
export async function expectInAlbum(who: Phone): Promise<void> {
  async function albums() {
    return (await who.store.folders()).folders.map((one) => one.notice?.kind);
  }
  await expect.poll(albums, { timeout: 10_000 }).toEqual([undefined]);
}

export async function expectRemoved(who: Phone): Promise<void> {
  async function notice() {
    return (await who.store.folders()).folders[0]?.notice?.kind;
  }
  await expect.poll(notice, { timeout: 8_000 }).toBe("removed");
}

/** Dora is in Ada's album and added `dora.jpg` to it. */
export async function doraWithAPhoto() {
  const album = await doraInAdasAlbum();
  const { ada, dora } = album;
  const file = join(dora.deps.cacheDir, "dora.jpg");
  dora.deps.fs.writeFileSync(file, new Uint8Array([1, 2, 3]));
  const albumOnDora = (await dora.store.folders()).folders[0]?.id;
  expect((await dora.store.add(file, "dora.jpg", albumOnDora))[0]).toBeNull();
  await expect.poll(() => photosOn(ada), { timeout: 5_000 }).toEqual(["dora.jpg"]);
  return album;
}

/** The names of the photos this phone shows. */
export async function photosOn(who: Phone): Promise<string[]> {
  const names = (await who.store.list({ all: true })).map(({ name }) => name);
  return names.toSorted();
}
