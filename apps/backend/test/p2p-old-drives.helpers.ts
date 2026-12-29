import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { Drive } from "../src/ports/drive-store.ts";
import { eventually } from "./real-peers.ts";
import type { Peer } from "./p2p-scenarios.ts";
import { smallPhoto } from "./small-photo.ts";

export interface ClearedOptions {
  why: string;
}

export async function ok<T>(
  result: Promise<readonly [{ message: string } | null, T | null]>,
): Promise<T> {
  const [err, value] = await result;
  if (err) throw new Error(err.message);
  return value as T;
}

export async function addPhoto(peer: Peer, folderId: string, name: string, seed: number) {
  const cache = join(peer.storageDir, "cache");
  mkdirSync(cache, { recursive: true });
  const display = join(cache, `${name}-display.jpg`);
  const thumb = join(cache, `${name}-thumb.jpg`);
  writeFileSync(display, smallPhoto(seed, seed + 1, seed + 2));
  writeFileSync(thumb, smallPhoto(seed + 10, seed + 11));
  await ok(peer.store.add(display, name, folderId, { thumb }));
}

/** Who asks with the owner's invite and is let in as a Collaborator; returns the asker's key. */
export async function letIn(owner: Peer, who: Peer, folderId: string, code: string) {
  const owned = (owner.store.debugState() as { identityDrive: string }).identityDrive;
  await ok(who.store.ask({ code, owner: owned }));
  const { requests } = await eventually(
    () => owner.store.requests(),
    (r) => r.requests.length > 0,
    `${who.name}'s ask on ${owner.name}`,
  );
  const key = requests[0].requesterKey;
  await ok(owner.store.respond(folderId, key, true, "member"));
  return key;
}

export interface OpenOptions {
  key: string;
  albumKey: Uint8Array | undefined;
}

export function open(peer: Peer, options: OpenOptions): Promise<Drive> {
  return ok(peer.drives.open(options.key, { timeoutMs: 10_000, albumKey: options.albumKey }));
}

/** The photo and preview paths the writer's own drive lists, by file name stem order. */
export async function pathsOn(drive: Drive, count: number) {
  const photos: string[] = [];
  await eventually(
    async () => {
      photos.length = 0;
      for await (const e of drive.list("/photos")) photos.push(e.path);
      return photos.length;
    },
    (n) => n >= count,
    "the photos listed",
  );
  photos.sort((a, b) => a.localeCompare(b));
  return photos.map((photo) => ({ photo, thumb: photo.replace("/photos/", "/thumbs/") }));
}

/** What Ben's own node gets from `path` once it knows the entry: the old keys, no app. */
export async function ask(drive: Drive, path: string) {
  await eventually(
    async () => {
      await drive.update();
      for await (const e of drive.list("/photos")) if (e.path === path) return true;
      for await (const e of drive.list("/thumbs")) if (e.path === path) return true;
      return false;
    },
    (known) => known,
    `${path} known`,
    10_000,
  );
  return drive.download(path, { timeoutMs: 8_000 });
}
