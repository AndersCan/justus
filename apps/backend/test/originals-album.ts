/** Real phones that share an Originals album, for the tests of originals. */
import { readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import type {
  AddedOriginal,
  AddOriginalArgs,
} from "../../../packages/core/src/photos/originals.ts";
import type { FolderSummary, Photo } from "../../../packages/core/src/photos/types.ts";
import type { HostConvert } from "../src/originals/convert-port.ts";
import type { PhotoStoreDeps } from "../src/photo-store.ts";
import { FakeLoopbackServer } from "./fakes/fake-store-deps.ts";
import { gridPicture } from "./originals-files.ts";
import { ok } from "./p2p-old-drives.helpers.ts";
import { albumIn, askToJoin, type Net, type Peer } from "./p2p-scenarios.ts";
import { eventually, realNet } from "./real-peers.ts";

/** One phone: its store, and the routes its page loads photos from. */
export interface Phone {
  peer: Peer;
  folderId: string;
  server: FakeLoopbackServer;
}

export interface JoinOptions {
  role?: "member" | "reader";
}

export interface AlbumOptions {
  /** Makes JPEGs on the Admin's phone; without it no phone converts. */
  convert?: HostConvert;
  /** On every phone: the most bytes of JPEGs made for other phones. */
  convertedCacheBytes?: number;
  /** The disk of every phone. */
  fs?: PhotoStoreDeps["fs"];
  /** What else one phone does, by its name. */
  phones?: Readonly<Record<string, PhoneOptions>>;
}

export interface PhoneOptions {
  /** Makes JPEGs on this phone. */
  convert?: HostConvert;
  isBlocked?: (identity: string) => boolean;
  /** A computer without mobile data, which fetches with no page open. */
  isUnmetered?: boolean;
}

export interface OriginalsAlbum {
  net: Net;
  /** The Admin's phone. */
  ada: Phone;
  join(name: string, options?: JoinOptions): Promise<Phone>;
  /** Starts a phone that was stopped again, with what it had on its disk. */
  restart(phone: Phone): Promise<Phone>;
}

const ADMIN = "Ada";

/** An album of Ada's that holds originals, with nobody else in it yet. */
export async function originalsAlbum(options: AlbumOptions = {}): Promise<OriginalsAlbum> {
  const net = await realNet();
  async function start(name: string, storageDir?: string) {
    const own = options.phones?.[name];
    const convert = name === ADMIN ? options.convert : own?.convert;
    const server = new FakeLoopbackServer();
    const { convertedCacheBytes, fs } = options;
    const loopback = server as unknown as PhotoStoreDeps["server"];
    const made = { convert, convertedCacheBytes };
    const kind = { isBlocked: own?.isBlocked, isUnmetered: own?.isUnmetered };
    const deps = { videoSwitch: "on", server: loopback, ...made, fs, ...kind };
    const peer = await net.peer(name, storageDir, deps as Parameters<Net["peer"]>[2]);
    return { peer, server };
  }
  const admin = await start(ADMIN);
  const [failed, made] = await admin.peer.store.createFolder("Trip", { kind: "originals" });
  if (failed) throw failed;
  const { id: folderId, shareKey } = made.folder;
  const ada = { ...admin, folderId };

  async function untilIn(peer: Peer, role: FolderSummary["role"]): Promise<string> {
    const album = await eventually(
      () => albumIn(peer.store, shareKey),
      (found) => found?.role === role && !found.pending && found.kind === "originals",
      `${peer.name} in the album`,
    );
    return album?.id ?? "";
  }

  return {
    net,
    ada,
    async join(name, { role = "member" } = {}) {
      const phone = await start(name);
      await askToJoin(ada.peer, folderId, phone.peer);
      const { requests } = await eventually(
        () => ada.peer.store.requests(),
        (waiting) => waiting.requests.length === 1,
        `${name}'s ask`,
      );
      const key = requests[0]?.requesterKey ?? "";
      const [refused] = await ada.peer.store.respond(folderId, key, true, role);
      if (refused) throw refused;
      return { ...phone, folderId: await untilIn(phone.peer, role) };
    },
    async restart({ peer, folderId: album }) {
      return { ...(await start(peer.name, peer.storageDir)), folderId: album };
    },
  };
}

export interface PickOptions {
  name: string;
  bytes: Uint8Array;
}

/** Stages a photo and its grid picture as the phone's own picker does. */
export function pick(phone: Phone, options: PickOptions): AddOriginalArgs {
  const { name, bytes } = options;
  const path = phone.peer.stage(name, bytes);
  const thumb = phone.peer.stage(`${name}-thumb.jpg`, gridPicture());
  return { path, thumb, name, folderId: phone.folderId };
}

export async function addTo(phone: Phone, options: PickOptions): Promise<AddedOriginal> {
  const [failed, added] = await phone.peer.store.addOriginal(pick(phone, options));
  if (failed) throw failed;
  return added;
}

export async function findPhoto(phone: Phone, name: string): Promise<Photo | undefined> {
  const photos = await phone.peer.store.list({ all: true });
  return photos.find((photo) => photo.name === name);
}

/** Waits until the phone lists the photo and `isReady` says yes to it. */
export async function untilPhoto(
  phone: Phone,
  options: { name: string; isReady?: (photo: Photo) => boolean },
): Promise<Photo> {
  const { name, isReady = () => true } = options;
  const photo = await eventually(
    () => findPhoto(phone, name),
    (found) => found !== undefined && isReady(found),
    `${name} on ${phone.peer.name}'s phone`,
  );
  if (photo === undefined) throw new Error(`${name} is not listed`);
  return photo;
}

/** Loads a photo as the page does. */
export function load(phone: Phone, url: string | undefined) {
  return phone.server.getForTest(new URL(url ?? "").pathname);
}

/** The sizes of all files in the phone's cache. */
export function cachedSizes(phone: Phone): number[] {
  const cache = join(phone.peer.storageDir, "cache");
  const entries = readdirSync(cache, { recursive: true, withFileTypes: true });
  const files = entries.filter((entry) => entry.isFile());
  return files.map((file) => statSync(join(file.parentPath, file.name)).size);
}

export interface ReturnOptions {
  admin: Phone;
  /** The drive of the person who is removed. */
  key: string;
}

/** The Admin removes the person of `phone` and lets them in again through a new link, which gives them a new drive. */
export async function removeAndReturn(phone: Phone, options: ReturnOptions): Promise<Phone> {
  const { admin, key } = options;
  const { store } = admin.peer;
  await ok(store.removeMember(admin.folderId, key));
  await eventually(
    () => phone.peer.store.folders(),
    ({ folders }) => folders[0]?.notice?.kind === "removed",
    "the removed phone hears it",
  );
  return letBackIn(phone, { admin });
}

/** The Admin lets the person of `phone`, whom they removed before, in again through a new link. */
export async function letBackIn(
  phone: Phone,
  { admin }: Pick<ReturnOptions, "admin">,
): Promise<Phone> {
  const { store } = admin.peer;
  await ok(store.turnOffInvite(admin.folderId));
  const linkEnd = Date.now() + 60 * 60_000;
  await ok(store.saveInviteLink(admin.folderId, linkEnd));
  const { folders } = await store.folders();
  const code = folders[0]?.invite?.code ?? "";
  await ok(phone.peer.store.ask({ code, owner: store.identity() ?? "", linkEnd }));
  const { requests } = await eventually(
    () => store.requests(),
    (waiting) => waiting.requests.length === 1,
    "the new ask",
  );
  const askedBy = requests[0]?.requesterIdentity ?? "";
  const requesterKey = requests[0]?.requesterKey ?? "";
  await ok(store.respond(admin.folderId, requesterKey, true, "member", { askedBy }));
  const { folders: back } = await eventually(
    () => phone.peer.store.folders(),
    (found) => found.folders[0]?.role === "member" && !found.folders[0].notice,
    "they are in the album again",
  );
  return { ...phone, folderId: back[0]?.id ?? "" };
}
