/**
 * An album as an earlier version left it once its Admin had handed it to someone else: `/admin.json`
 * on the old Admin's drive, the lists on the new Admin's drive, and both phones' saved records.
 * No phone hands an album over any more, but these albums still open.
 */
import { join } from "node:path";
import { createPhotoStore, type PhotoStore } from "../../src/photo-store.ts";
import {
  handoverMessage,
  type HandoverPackage,
  type HandoverProof,
  type Removal,
} from "../../src/membership/records.ts";
import type { Drive, DriveStore } from "../../src/ports/drive-store.ts";
import { restarted, type FakeStoreDeps } from "./fake-store-deps.ts";
import { albumKeyIn } from "../p2p-scenarios.ts";

const LIST_PATHS = [
  "/viewers.json",
  "/folder.json",
  "/removed.json",
  "/earlier.json",
  "/former.json",
  "/members.json",
];
const READ = { timeoutMs: 5_000 };

export interface HandoverPhone {
  deps: FakeStoreDeps;
  store: PhotoStore;
  /** Unset after {@link handOver} for the new Admin: the album keeps the key it was handed over with until a test sets this or restarts the phone. */
  makesKeys?: boolean;
}

export interface HandOverOptions {
  from: HandoverPhone;
  to: HandoverPhone;
  /** The old Admin's album. */
  folderId: string;
  /** Changes a phone's fresh parts before its store starts, as a test's own wrappers do. */
  prepare?: (phone: HandoverPhone, deps: FakeStoreDeps) => void;
  /** False leaves the old Admin's phone closed, as one that is off. */
  reopenFrom?: boolean;
}

interface SavedAlbum {
  id: string;
  shareKey: string;
  driveKey: string;
  adminChain?: string[];
  invite?: HandoverPackage["invite"];
  retiredInvites?: string[];
  handoverChains?: Record<string, HandoverProof[]>;
  removals?: Record<string, Removal>;
  albumKeys?: Array<{ id: string }>;
  [field: string]: unknown;
}
interface Saved {
  name: string;
  folders: SavedAlbum[];
}

const statePath = (deps: ClosedPhone) => join(deps.storageDir, "justus.json");
const readState = (deps: ClosedPhone): Saved =>
  JSON.parse(deps.fs.readFileSync(statePath(deps), "utf8"));

function present<T>(value: T | undefined, what: string): T {
  if (value === undefined) throw new Error(`no ${what}`);
  return value;
}

async function openIn(deps: ClosedPhone, key: string): Promise<Drive> {
  const saved = deps.fs.readFileSync(statePath(deps), "utf8");
  const albumKey = albumKeyIn(saved, { driveKey: key });
  const [error, drive] = await deps.drives.open(key, { ...READ, albumKey });
  if (error) throw error;
  await drive.update();
  return drive;
}

const readJson = async (drive: Drive, path: string) =>
  JSON.parse((await drive.readSmall(path, 1 << 20, READ)) ?? "{}");

/** Copies the lists from the old Admin's drive as the new Admin's phone did: itself off the members, the old Admin's drive an earlier one. */
async function takeLists(from: Drive, to: Drive, leaving: { name: string; keyId?: string }) {
  for (const path of LIST_PATHS) {
    const file = await readJson(from, path);
    if (path === "/earlier.json") {
      const others = (file.earlier ?? []).filter((e: { key: string }) => e.key !== from.key);
      Object.assign(file, { version: 1, earlier: [...others, { key: from.key, ...leaving }] });
    }
    if (path === "/members.json") {
      file.members = Object.fromEntries(
        Object.entries<{ key: string }>(file.members ?? {}).filter(([, m]) => m.key !== to.key),
      );
    }
    if (Object.keys(file).length > 0) await to.put(path, Buffer.from(JSON.stringify(file)));
  }
}

/** The new Admin's phone held every photo before it took the album. */
async function holdPhotos(drive: Drive) {
  for (const dir of ["/photos", "/thumbs"]) {
    for await (const entry of drive.list(dir)) await drive.download(entry.path, READ);
  }
}

interface HoldsNewKeyOptions {
  onRefused: () => void;
}

/** The new Admin's phone makes no album key until `phone.makesKeys`, so the album stays as it was handed over. `onRefused` hears each try. */
function holdsNewKey(phone: HandoverPhone, options: HoldsNewKeyOptions): void {
  const drives = phone.deps.drives;
  const held: typeof drives = Object.create(drives);
  held.newAlbumKey = () => {
    if (phone.makesKeys) return drives.newAlbumKey();
    options.onRefused();
    return [new Error("this phone makes no key yet"), null];
  };
  phone.deps.drives = held;
  phone.makesKeys = false;
}

/** The phone sends no `handoverDone` until `held.on` is false, so the old Admin's phone keeps the album. */
export function holdsDone(deps: FakeStoreDeps, held: { on: boolean }): void {
  const { network } = deps;
  const sendAnswer = network.sendAnswer.bind(network);
  network.sendAnswer = (...[conn, message]: Parameters<typeof sendAnswer>) => {
    const isDone = JSON.stringify(message).includes('"handoverDone"');
    return held.on && isDone ? Promise.resolve(false) : sendAnswer(conn, message);
  };
}

interface ClosedPhone {
  drives: DriveStore;
  fs: {
    readFileSync(path: string, encoding: "utf8"): string;
    writeFileSync(path: string, text: string): void;
  };
  storageDir: string;
}
export interface WriteHandoverOptions {
  from: ClosedPhone;
  to: ClosedPhone;
  folderId: string;
}

/** Writes both phones' lists and records, for phones whose app is closed. The returned step writes `/admin.json`, the old Admin's last write. */
export async function writeHandover(options: WriteHandoverOptions): Promise<() => Promise<void>> {
  const { from, to, folderId } = options;
  const [fromState, toState] = [readState(from), readState(to)];
  const old = present(
    fromState.folders.find((folder) => folder.id === folderId),
    "album",
  );
  const own = present(
    toState.folders.find((folder) => folder.shareKey === old.shareKey),
    "album on the new phone",
  );
  const invite = present(old.invite, "invite");

  const oldDrive = await openIn(from, old.adminChain?.at(-1) ?? old.driveKey);
  const newDrive = await openIn(to, own.driveKey);
  const identity = await to.drives.keyOf("");
  const fromIdentity = await from.drives.keyOf("");
  const chains: Record<string, HandoverProof[]> = {};
  for (const code of [invite.code, ...(old.retiredInvites ?? [])]) {
    const [error, signed] = await from.drives.signAsIdentity(handoverMessage(code, identity));
    if (error) throw error;
    chains[code] = [
      ...(old.handoverChains?.[code] ?? []),
      { from: fromIdentity, to: identity, ...signed },
    ];
  }

  const keyId = old.albumKeys?.[0]?.id;
  await takeLists(oldDrive, newDrive, { name: fromState.name, ...(keyId ? { keyId } : {}) });
  const next = { key: newDrive.key, identity, name: toState.name };
  const { answers, declinedAsks, removals, retiredInvites, retiredWhy } = old;
  // As the package did: a removal the old Admin made is told under their name.
  const told = Object.entries(removals ?? {}).map(([id, removal]) => [
    id,
    { by: fromState.name, ...removal },
  ]);
  const admin = {
    fromName: fromState.name,
    invite: { code: invite.code, links: invite.links },
    answers,
    declinedAsks,
    removals: removals && Object.fromEntries(told),
    retiredInvites,
    retiredWhy,
    chains,
  };
  own.takingOver = { from: fromIdentity, fromName: fromState.name, admin };
  old.handover = { to: next, at: Date.now(), written: true, chains };
  from.fs.writeFileSync(statePath(from), JSON.stringify(fromState));
  to.fs.writeFileSync(statePath(to), JSON.stringify(toState));

  const note = JSON.stringify({ version: 1, next, at: Date.now() });
  return () => oldDrive.put("/admin.json", Buffer.from(note));
}

/** Closes both phones, writes what the handover left, and starts them again: `to` finds itself the Admin. */
export async function handOver(options: HandOverOptions): Promise<void> {
  const { from, to, folderId } = options;
  await Promise.all([from.store.close(), to.store.close()]);
  const [fromDeps, toDeps] = [restarted(from.deps), restarted(to.deps)];
  for (const { driveKey } of readState(fromDeps).folders.filter(({ id }) => id === folderId)) {
    await holdPhotos(await openIn(toDeps, driveKey));
  }
  const writeNote = await writeHandover({ from: fromDeps, to: toDeps, folderId });
  await toDeps.drives.close();

  const { promise: refused, resolve: onRefused } = Promise.withResolvers<void>();
  async function start(phone: HandoverPhone): Promise<void> {
    phone.deps = restarted(phone.deps);
    if (phone === to) holdsNewKey(phone, { onRefused });
    options.prepare?.(phone, phone.deps);
    phone.store = createPhotoStore(phone.deps);
    await phone.store.ready();
  }
  await start(to);
  // Once the new Admin's phone serves the lists: every phone follows this write.
  await writeNote();
  await fromDeps.drives.close();
  // A phone that finds it is the Admin tries to change the key at once: past that try, the album stays put.
  if (!to.makesKeys) await refused;
  if (options.reopenFrom !== false) await start(from);
}
