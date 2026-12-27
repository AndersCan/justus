/** Real phones that share an Originals album, for the tests of originals. */
import { mkdirSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import {
  GPS_EXIF,
  jpeg,
  segment,
} from "../../../packages/core/src/photos/inspect/testing-photo.ts";
import type { HostConvert } from "../src/originals/convert-port.ts";
import type { PhotoStoreDeps } from "../src/photo-store.ts";
import { FakeLoopbackServer } from "./fakes/fake-store-deps.ts";
import { albumIn, askToJoin, type Net, type Peer } from "./p2p-scenarios.ts";
import { eventually, realNet } from "./real-peers.ts";

type Store = Peer["store"];
type Photo = Awaited<ReturnType<Store["list"]>>[number];
type AddOriginalArgs = Parameters<Store["addOriginal"]>[0];
type AddedOriginal = NonNullable<Awaited<ReturnType<Store["addOriginal"]>>[1]>;
type AlbumRole = NonNullable<Awaited<ReturnType<typeof albumIn>>>["role"];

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
    const convert = name === ADMIN ? options.convert : undefined;
    const server = new FakeLoopbackServer();
    const { convertedCacheBytes, fs } = options;
    const loopback = server as unknown as PhotoStoreDeps["server"];
    const deps = { server: loopback, convert, convertedCacheBytes, fs };
    const peer = await net.peer(name, storageDir, deps as Parameters<Net["peer"]>[2]);
    return { peer, server };
  }
  const admin = await start(ADMIN);
  const [failed, made] = await admin.peer.store.createFolder("Trip", { kind: "originals" });
  if (failed) throw failed;
  const { id: folderId, shareKey } = made.folder;
  const ada = { ...admin, folderId };

  async function untilIn(peer: Peer, role: AlbumRole): Promise<string> {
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

/** A photo of about `kilobytes` that names the place it was taken; `seed` makes its bytes its own. */
export function photoOf(kilobytes: number, seed: number): Buffer {
  const filler = Array.from({ length: Math.ceil(kilobytes / 60) }, () =>
    segment(0xef, new Uint8Array(60 * 1024).fill(seed)),
  );
  return Buffer.from(jpeg({ width: 400, height: 300, extra: [GPS_EXIF, ...filler] }));
}

export const GRID_PICTURE = Buffer.from(jpeg({ width: 100, height: 75 }));

export interface PickOptions {
  name: string;
  bytes: Uint8Array;
}

/** Stages a photo and its grid picture as the phone's own picker does. */
export function pick(phone: Phone, options: PickOptions): AddOriginalArgs {
  const { name, bytes } = options;
  const folder = join(phone.peer.storageDir, "cache", "imports", "originals");
  mkdirSync(folder, { recursive: true });
  const path = join(folder, name);
  const thumb = `${path}-thumb.jpg`;
  writeFileSync(path, bytes);
  writeFileSync(thumb, GRID_PICTURE);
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
