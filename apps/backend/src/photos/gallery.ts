/**
 * Adding a photo to this device's drive in an album, and reading the album's
 * gallery off its members' drives, over the drive port. photo-store keeps the
 * session state and serves the photos.
 */
import type { Drive, DriveEntry } from "../ports/drive-store";
import { RENDITION_EXT, type Role, type VideoRecord } from "@justus/core";
import { deriveGallery, type DerivedPhoto, type DriveScan } from "../gallery-order";
import { parseDeviceName, parseRemoved, type RemovedFile } from "../membership/records";
import { errText, short, type P2pLog } from "../p2p-log.ts";
import { MAX_REMOVED_BYTES, readRecord } from "../membership/join.ts";

export const DRIVE_PATH_PHOTOS = "/photos";
/** Thumbnails, one per photo, at `/thumbs/<id>.jpg`. Kept out of `/photos` so
 * the gallery derivation never mistakes one for a photo. */
export const DRIVE_PATH_THUMBS = "/thumbs";
export const DRIVE_PATH_REMOVED = "/removed.json";
const DRIVE_PATH_DEVICE = "/device.json";

export type GalleryLog = P2pLog;

/** The drives an album holds on this device. */
export type AlbumDrives = {
  role: Role;
  /** The Admin's share drive. */
  folderDrive: Drive;
  /** The drive this device writes to in the album (the folder drive for the Admin). */
  selfDrive: Drive;
  /** Other members' drives, opened read-only, by key. */
  memberDrives: ReadonlyMap<string, Drive>;
  /** This device was removed: it keeps showing its own photos. */
  removed?: boolean;
};

export type GallerySource = { key: string; drive: Drive };

export type PhotoMeta = {
  addedAt: number;
  name: string;
  mime: string;
  sha256?: string;
  takenAt?: string;
  /** The photo has a thumbnail at `/thumbs/<id>.jpg`; unset for photos added
   * before thumbnails existed. */
  thumb?: true;
  /** Set for a video. */
  video?: VideoRecord;
};

export type NewPhoto = {
  id: string;
  /** Lowercased, with the dot, or "". */
  ext: string;
  bytes: Uint8Array;
  /** A JPEG thumbnail, written first at /thumbs/<id>.jpg. */
  thumb?: Uint8Array;
  name: string;
  mime: string;
  sha256: string;
  takenAt?: string;
  /** When this phone added it; the caller keeps a phone's adds strictly increasing. */
  addedAt?: number;
};

export type AddedPhoto = Omit<DerivedPhoto, "memberName">;

export type GalleryError = { kind: "write-failed"; message: string };
/** The repo's error tuple (ADR 0002 decision 8). */
export type GalleryResult<T> = [GalleryError, null] | [null, T];

/**
 * The drives whose `/photos` make up the gallery for this device's role:
 * the Admin's drive first, then this device's own, then the other members'.
 */
export function galleryDrives(album: AlbumDrives): GallerySource[] {
  const { role, folderDrive, selfDrive, memberDrives, removed } = album;
  const creatorKey = folderDrive.key;
  const sources: GallerySource[] = [];
  const seen = new Set<string>();
  function add(source: GallerySource) {
    if (seen.has(source.key)) return;
    seen.add(source.key);
    if (source.key === creatorKey) sources.unshift(source);
    else sources.push(source);
  }
  if (role === "creator" || role === "member" || removed)
    add({ key: selfDrive.key, drive: selfDrive });
  if (role === "reader" || role === "member") add({ key: creatorKey, drive: folderDrive });
  for (const [key, drive] of memberDrives) add({ key, drive });
  return sources;
}

/** The album's photos, its tombstones, and whether everything was read. */
export type Gallery = {
  photos: DerivedPhoto[];
  removed: RemovedFile["removed"];
  /** Drives whose photo list could not be read now. */
  unread: GallerySource[];
  /** False when a drive scan or the `/removed.json` read threw. A missing file is still complete. */
  complete: boolean;
};

/** Longest a drive's photo list may take before the gallery stops waiting for it. */
export const SCAN_TIMEOUT_MS = 3000;

/** The drive as this device has it: a read or a list asks no other phone, and goes through an older version when it must. */
export function asItIsHere(drive: Drive): Drive {
  return {
    ...drive,
    readSmall: (path, maxBytes, options) =>
      drive.readSmall(path, maxBytes, { timeoutMs: SCAN_TIMEOUT_MS, ...options, wait: false }),
    list: (dir) => drive.list(dir, { wait: false, older: true }),
    // A list can be of an older version than the newest, so none counts as one of a known version.
    version: () => Number.NaN,
  };
}

export interface ListPhotosOptions {
  wait: false;
  /** As in `Drive.list`. */
  older?: true;
  /** Told the whole list when it ends after "timeout" was answered, as with a big album on a slow disk. */
  onLate?: (entries: DriveEntry[]) => void;
}

/**
 * The drive's photos, or "timeout" when the list did not come in time. Without `wait: false` it also
 * waits for a peer to send what this device lacks of the list; when nobody has it, that never ends.
 */
export async function listPhotosInTime(
  drive: Drive,
  options?: ListPhotosOptions,
): Promise<DriveEntry[] | "timeout"> {
  const { onLate, ...listOptions } = options ?? {};
  let isLate = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timedOut = new Promise<"timeout">((resolve) => {
    timer = setTimeout(() => {
      isLate = true;
      resolve("timeout");
    }, SCAN_TIMEOUT_MS);
  });
  async function scan(): Promise<DriveEntry[]> {
    const entries: DriveEntry[] = [];
    for await (const entry of drive.list(DRIVE_PATH_PHOTOS, listOptions)) entries.push(entry);
    if (isLate) onLate?.(entries);
    return entries;
  }
  try {
    return await Promise.race([scan(), timedOut]);
  } finally {
    clearTimeout(timer);
  }
}

export interface ListGalleryOptions {
  removedFrom: Drive;
  memberName: (key: string) => string | undefined;
  log: GalleryLog;
  /** Each drive's entries as last read whole, by drive key; this call updates it. */
  lastEntries?: Map<string, DriveScan["entries"]>;
  /** The same for a drive of which only a part is here, until it is read whole; this call updates it. */
  lastPart?: Map<string, DriveScan["entries"]>;
  /** Each drive's `/removed.json` text as last read, by drive key; this call updates it. */
  lastRemoved?: Map<string, string>;
  /** A list that did not come in time came after all, and shows other photos or is whole now: another call has it in `lastEntries`. */
  onLate?: (driveKey: string) => void;
}

/** Where a whole list of a drive was begun: its place in the order of all lists, and the drive's version then. */
interface ListStart {
  begun: number;
  version: number;
}

const listStarts = new WeakMap<readonly DriveEntry[], ListStart>();
let listsBegun = 0;

interface SameListOptions {
  before: readonly DriveEntry[] | undefined;
}

function isSameList(entries: readonly DriveEntry[], options: SameListOptions): boolean {
  const { before } = options;
  if (before?.length !== entries.length) return false;
  return entries.every(({ path, size }, n) => path === before[n]?.path && size === before[n]?.size);
}

/**
 * Reads the album's gallery off its drives. A drive it cannot list is logged and shown as far as its
 * list is all here, else as `lastPart` or `lastEntries` has it, or skipped when nothing does.
 */
export async function listGallery(
  sources: GallerySource[],
  options: ListGalleryOptions,
): Promise<Gallery> {
  const { removedFrom, memberName, log, lastEntries, lastPart, lastRemoved, onLate } = options;
  const unread: GallerySource[] = [];
  function lastRead(source: GallerySource): DriveScan | null {
    unread.push(source);
    const entries = lastPart?.get(source.key) ?? lastEntries?.get(source.key);
    return entries ? { key: source.key, entries } : null;
  }
  /** The newest version that is all here, which grows while the rest comes, or the drive as last read. */
  async function olderOrLastRead(source: GallerySource): Promise<DriveScan | null> {
    const last = lastRead(source);
    const whole = lastEntries?.get(source.key);
    const older = await listPhotosInTime(source.drive, { wait: false, older: true }).catch(
      () => "timeout" as const,
    );
    // Another list can have read the drive whole meanwhile, which is newer.
    const wholeNow = lastEntries?.get(source.key);
    if (wholeNow && wholeNow !== whole) return { key: source.key, entries: wholeNow };
    if (older === "timeout") return last;
    lastPart?.set(source.key, older);
    return { key: source.key, entries: older };
  }
  interface WholeListOptions {
    key: string;
    start: ListStart;
  }
  /** Keeps the list unless one that was begun later is there already. */
  function keepWhole(entries: DriveEntry[], options: WholeListOptions): void {
    const { key, start } = options;
    const kept = lastEntries?.get(key);
    const isOlder = kept !== undefined && (listStarts.get(kept)?.begun ?? 0) > start.begun;
    if (isOlder) return;
    listStarts.set(entries, start);
    lastEntries?.set(key, entries);
    lastPart?.delete(key);
  }
  /**
   * The kept list, while nothing was written to the drive since it was begun. An outdated one must never pass
   * as whole: a computer that has every photo of it says so, and phones then clear their originals.
   */
  function stillWhole({ key, drive }: GallerySource): DriveEntry[] | undefined {
    const kept = lastEntries?.get(key);
    return kept && listStarts.get(kept)?.version === drive.version() ? kept : undefined;
  }
  async function nameOf({ key, drive }: GallerySource): Promise<[string, string]> {
    const known = memberName(key);
    if (known !== undefined) return [key, known];
    const record = await readRecord(drive, {
      path: DRIVE_PATH_DEVICE,
      log,
      timeoutMs: SCAN_TIMEOUT_MS,
    });
    return [key, parseDeviceName(record)];
  }
  // Beside the other reads, so drives that stay silent cost one wait together.
  const namesRead = Promise.all(sources.map(nameOf));
  let complete = true;
  let removedText: string | null = null;
  try {
    const text = await removedFrom.readSmall(DRIVE_PATH_REMOVED, MAX_REMOVED_BYTES, {
      timeoutMs: SCAN_TIMEOUT_MS,
    });
    removedText = text ?? null;
    if (text === undefined) lastRemoved?.delete(removedFrom.key);
    else lastRemoved?.set(removedFrom.key, text);
  } catch (thrown: unknown) {
    // Deleted photos stay hidden while the list cannot be read: use the text as last read.
    removedText = lastRemoved?.get(removedFrom.key) ?? null;
    complete = false;
    log("error", {
      where: "drive.read",
      drive: short(removedFrom.key),
      path: DRIVE_PATH_REMOVED,
      err: errText(thrown),
    });
  }
  const removed = parseRemoved(removedText);

  // Hyperbee ignores `wait: false` for a drive whose peer is gone: its iteration never ends
  // (trace: justus#853 same-name spec, `list.readFrom done` then no `scanned`). So each drive
  // gets a bound, and the drives are scanned in parallel so one stuck drive holds no other.
  const results = await Promise.all(
    sources.map(async ({ key, drive }): Promise<DriveScan | null> => {
      let shown: DriveScan | null = null;
      let answeredWhole = false;
      function keepLate(entries: DriveEntry[], start: ListStart): void {
        keepWhole(entries, { key, start });
        const now = lastEntries?.get(key);
        const showsOther = now && !isSameList(now, { before: shown?.entries });
        // The same photos, but whoever counts them waits for a whole list, which the next call has.
        const isWholeNow = !answeredWhole && start.version === drive.version();
        if (showsOther || isWholeNow) onLate?.(key);
      }
      try {
        const start = { begun: ++listsBegun, version: drive.version() };
        const entries = await listPhotosInTime(drive, {
          wait: false,
          onLate: (late) => keepLate(late, start),
        });
        if (entries === "timeout") {
          log("error", { where: "drive.scan", drive: short(key), err: "list timed out" });
          const whole = stillWhole({ key, drive });
          if (whole) {
            answeredWhole = true;
            shown = { key, entries: whole };
          } else {
            complete = false;
            shown = lastRead({ key, drive });
          }
          return shown;
        }
        keepWhole(entries, { key, start });
        return { key, entries };
      } catch (e: unknown) {
        complete = false;
        log("error", { where: "drive.scan", drive: short(key), err: errText(e) });
        return olderOrLastRead({ key, drive });
      }
    }),
  );
  const scans = results.filter((scan) => scan !== null);

  const names = new Map(await namesRead);
  return {
    photos: deriveGallery(scans, removed, (k) => names.get(k) ?? "Unknown device"),
    removed,
    unread,
    complete,
  };
}

/** Writes one photo, and its thumbnail first, to this device's drive. */
export async function addPhoto(drive: Drive, photo: NewPhoto): Promise<GalleryResult<AddedPhoto>> {
  const { id, ext, bytes, thumb, name, mime, sha256, takenAt } = photo;
  const addedAt = photo.addedAt ?? Date.now();
  const metadata: PhotoMeta = {
    addedAt,
    name,
    mime,
    sha256,
    ...(takenAt ? { takenAt } : {}),
    ...(thumb ? { thumb: true as const } : {}),
  };
  try {
    // The thumbnail goes first, so a peer that sees the photo can show it.
    if (thumb) await drive.put(`${DRIVE_PATH_THUMBS}/${id}${RENDITION_EXT}`, thumb);
    await drive.put(`${DRIVE_PATH_PHOTOS}/${id}${ext}`, bytes, { metadata });
  } catch (e: unknown) {
    return [{ kind: "write-failed", message: errText(e) }, null];
  }
  return [
    null,
    {
      driveKey: drive.key,
      id,
      ext,
      name,
      mime,
      size: bytes.length,
      addedAt,
      sha256,
      ...(takenAt ? { takenAt } : {}),
      ...(thumb ? { hasThumb: true as const } : {}),
    },
  ];
}
