/**
 * Brings this phone's own photos in an Originals album to its new drive, when it comes back after a Remove.
 * It may have cleared some of them, so what is not here has to come from another phone first.
 */
import { isSha256Hex } from "@justus/core";
import { idOfPath } from "../albums/move";
import { COPY_STALL_MS, REFETCH_STALL_MS } from "../drive-copy";
import { isHexKey } from "../membership/records";
import type { Drive, DriveEntry } from "../ports/drive-store";

/** How long all photos together wait for a phone that has them. */
const FIND_HOLDER_MS = 5_000;
const LOOK_AGAIN_MS = 250;
const HOLDER_ANSWER_MS = 1_000;

/** An own photo that is on the old drive only: its bytes were not here when this phone came back. */
export interface LeftOutPhoto {
  id: string;
  name: string;
  /** The old drive. */
  driveKey: string;
  /** Of its bytes. */
  sha256?: string;
  /** The person put the line about it away. It still comes back. */
  isDismissed?: true;
}

/** The saved list; anything that does not look like it is dropped. */
export function parseLeftOut(value: unknown): LeftOutPhoto[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((photo: Partial<LeftOutPhoto> | null) => {
    const { id, name, driveKey, sha256, isDismissed } = photo ?? {};
    const isWhole =
      typeof id === "string" && typeof name === "string" && typeof driveKey === "string";
    if (!isWhole || !isHexKey(driveKey)) return [];
    const extra = {
      ...(isSha256Hex(sha256) ? { sha256 } : {}),
      ...(isDismissed === true ? { isDismissed } : {}),
    };
    return [{ id, name, driveKey, ...extra }];
  });
}

export interface BringAlongOptions {
  from: Drive;
  to: Drive;
  /** Ids that were deleted: they stay behind and are not left out. */
  deleted: ReadonlySet<string>;
}

/**
 * Copies every photo and video that is here, with its grid picture, and gives the ones that are not. A file that
 * is on `to` already is skipped, so a run cut short can be repeated. Rejects when one that is here, or may be,
 * cannot be copied.
 */
export async function bringAlong(options: BringAlongOptions): Promise<LeftOutPhoto[]> {
  const { from, to, deleted } = options;
  const leftOut = new Map<string, LeftOutPhoto>();
  const pickedAgain = new Set(
    (await entriesOf(to, "/photos")).map(({ metadata }) => metadata.sha256),
  );
  for (const { path, size, metadata } of await missingOn(to, { from, dir: "/photos" })) {
    const id = idOfPath(path);
    if (deleted.has(id)) continue;
    if ((await from.wholeHere(path, { bytes: size })) === "notHere") {
      const name = typeof metadata.name === "string" ? metadata.name : id;
      const { sha256 } = metadata;
      if (!isSha256Hex(sha256)) leftOut.set(id, { id, name, driveKey: from.key });
      else if (!pickedAgain.has(sha256)) leftOut.set(id, { id, name, driveKey: from.key, sha256 });
      continue;
    }
    const copied = await from.copyTo(path, to, { timeoutMs: COPY_STALL_MS });
    if (copied !== "copied") throw new Error(`return: cannot read ${path}`);
  }
  for (const { path } of await missingOn(to, { from, dir: "/thumbs" })) {
    const id = idOfPath(path);
    // Without its grid picture a photo is still a photo, so a missing one stops nothing.
    if (!deleted.has(id) && !leftOut.has(id)) {
      await from.copyTo(path, to, { timeoutMs: REFETCH_STALL_MS });
    }
  }
  return [...leftOut.values()];
}

export interface BringBackOptions {
  from: Drive;
  to: Drive;
  /** Of `from`. */
  photos: readonly LeftOutPhoto[];
  /** Whether a connected phone notes that it has the photo. */
  isNoted: (id: string) => boolean;
  /** False once this phone is out of the album, or goes on with another drive than `to`: nothing more is fetched. */
  mayGoOn: () => boolean;
  /** Runs a step while nothing is added to the album. */
  inTurn: (step: () => Promise<void>) => Promise<void>;
  /** Called for each photo once it is on `to`. */
  onBack: (id: string) => Promise<void>;
  /** Called for a photo that stays away, as its person has picked the same file again. */
  onPickedAgain: (id: string) => void;
}

/** Fetches photos that were left out from phones that have them, each until nothing more comes for 5 seconds. */
export async function bringBack(options: BringBackOptions): Promise<void> {
  const { from, to, photos, mayGoOn, inTurn } = options;
  const ids = new Set(photos.map(({ id }) => id));
  const until = Date.now() + FIND_HOLDER_MS;
  for (const entry of await entriesOf(from, "/photos")) {
    if (!mayGoOn()) return;
    if (!ids.has(idOfPath(entry.path))) continue;
    if (
      (await findOn(to, entry)) === "missing" &&
      !(await isFetched(entry, { ...options, until }))
    ) {
      continue;
    }
    await inTurn(() => putBack(entry, options));
  }
}

async function isFetched(entry: DriveEntry, options: IsInReachOptions): Promise<boolean> {
  const { path } = entry;
  const { from, mayGoOn } = options;
  if (!(await isInReach(path, options))) return false;
  if ((await from.download(path, { timeoutMs: REFETCH_STALL_MS })) !== "here") return false;
  if (!mayGoOn()) return false;
  // Without its grid picture a photo is still a photo.
  await from.download(thumbOf(path), { timeoutMs: REFETCH_STALL_MS });
  return true;
}

/** Everything is on this phone by now, so this only copies from disk to disk. */
async function putBack(entry: DriveEntry, options: BringBackOptions): Promise<void> {
  const { from, to, mayGoOn, onBack, onPickedAgain } = options;
  const { path } = entry;
  const id = idOfPath(path);
  // Waiting for the turn can take long.
  if (!mayGoOn()) return;
  const found = await findOn(to, entry);
  if (found === "pickedAgain") return onPickedAgain(id);
  if (found === "missing") {
    const thumb = thumbOf(path);
    if (await from.has(thumb)) await from.copyTo(thumb, to, { timeoutMs: REFETCH_STALL_MS });
    if ((await from.copyTo(path, to, { timeoutMs: COPY_STALL_MS })) !== "copied") return;
  }
  await onBack(id);
}

function thumbOf(path: string): string {
  return `/thumbs/${idOfPath(path)}.jpg`;
}

/** "here": a run that was cut short copied it. "pickedAgain": the same bytes are there as another photo. */
async function findOn(
  to: Drive,
  { path, size, metadata }: DriveEntry,
): Promise<"here" | "pickedAgain" | "missing"> {
  const entries = await entriesOf(to, "/photos");
  if (entries.some((entry) => entry.path === path && entry.size === size)) return "here";
  const { sha256 } = metadata;
  const isPicked = isSha256Hex(sha256) && entries.some((entry) => entry.metadata.sha256 === sha256);
  return isPicked ? "pickedAgain" : "missing";
}

async function entriesOf(drive: Drive, dir: string): Promise<DriveEntry[]> {
  const entries: DriveEntry[] = [];
  for await (const entry of drive.list(dir)) entries.push(entry);
  return entries;
}

interface MissingOnOptions {
  from: Drive;
  dir: string;
}

async function missingOn(to: Drive, options: MissingOnOptions): Promise<DriveEntry[]> {
  const { from, dir } = options;
  const sizes = new Map((await entriesOf(to, dir)).map(({ path, size }) => [path, size]));
  return (await entriesOf(from, dir)).filter(({ path, size }) => sizes.get(path) !== size);
}

interface IsInReachOptions extends Pick<BringBackOptions, "from" | "isNoted" | "mayGoOn"> {
  /** Until when phones that just connect are waited for. */
  until: number;
}

async function isInReach(path: string, options: IsInReachOptions): Promise<boolean> {
  const { from, isNoted, mayGoOn, until } = options;
  while (mayGoOn()) {
    if (isNoted(idOfPath(path))) return true;
    const said = await from.heldByPeer?.(path, { timeoutMs: HOLDER_ANSWER_MS });
    if (said === "yes") return mayGoOn();
    if (Date.now() >= until) return false;
    await new Promise((resolve) => setTimeout(resolve, LOOK_AGAIN_MS));
  }
  return false;
}
