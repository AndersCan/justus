/**
 * Brings this phone's own photos in an Originals album to its new drive, when it comes back after a Remove.
 * It may have cleared some of them, so what is not here has to come from another phone first.
 */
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
}

/** The saved list; anything that does not look like it is dropped. */
export function parseLeftOut(value: unknown): LeftOutPhoto[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((photo: Partial<LeftOutPhoto> | null) => {
    const { id, name, driveKey } = photo ?? {};
    const isWhole =
      typeof id === "string" && typeof name === "string" && typeof driveKey === "string";
    return isWhole && isHexKey(driveKey) ? [{ id, name, driveKey }] : [];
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
  for (const { path, size, metadata } of await missingOn(to, { from, dir: "/photos" })) {
    const id = idOfPath(path);
    if (deleted.has(id)) continue;
    if ((await from.wholeHere(path, { bytes: size })) === "notHere") {
      const name = typeof metadata.name === "string" ? metadata.name : id;
      leftOut.set(id, { id, name, driveKey: from.key });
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
  /** Called for each photo once it is on `to`. */
  onBack: (id: string) => Promise<void>;
}

/** Fetches photos that were left out from phones that have them, each until nothing more comes for 5 seconds. */
export async function bringBack(options: BringBackOptions): Promise<void> {
  const { from, to, photos, onBack } = options;
  const ids = new Set(photos.map(({ id }) => id));
  const until = Date.now() + FIND_HOLDER_MS;
  for (const { path } of await missingOn(to, { from, dir: "/photos" })) {
    const id = idOfPath(path);
    if (!ids.has(id) || !(await isInReach(path, { ...options, until }))) continue;
    if ((await from.download(path, { timeoutMs: REFETCH_STALL_MS })) !== "here") continue;
    const thumb = `/thumbs/${id}.jpg`;
    await from.copyTo(thumb, to, { timeoutMs: REFETCH_STALL_MS });
    if ((await from.copyTo(path, to, { timeoutMs: COPY_STALL_MS })) === "copied") await onBack(id);
  }
}

interface MissingOnOptions {
  from: Drive;
  dir: string;
}

async function missingOn(to: Drive, options: MissingOnOptions): Promise<DriveEntry[]> {
  const { from, dir } = options;
  const sizes = new Map<string, number>();
  for await (const { path, size } of to.list(dir)) sizes.set(path, size);
  const missing: DriveEntry[] = [];
  for await (const entry of from.list(dir)) {
    if (sizes.get(entry.path) !== entry.size) missing.push(entry);
  }
  return missing;
}

interface IsInReachOptions extends Pick<BringBackOptions, "from" | "isNoted"> {
  /** Until when phones that just connect are waited for. */
  until: number;
}

async function isInReach(path: string, options: IsInReachOptions): Promise<boolean> {
  const { from, isNoted, until } = options;
  for (;;) {
    if (isNoted(idOfPath(path))) return true;
    const said = await from.heldByPeer?.(path, { timeoutMs: HOLDER_ANSWER_MS });
    if (said === "yes") return true;
    if (Date.now() >= until) return false;
    await new Promise((resolve) => setTimeout(resolve, LOOK_AGAIN_MS));
  }
}
