import type { Drive } from "../ports/drive-store";
import { parseSpoolName } from "../spool-name";
import { DRIVE_PATH_PHOTOS, DRIVE_PATH_THUMBS } from "./gallery";

const THUMB_EXT = "thumb.jpg";

interface PathsOptions {
  paths: ReadonlySet<string>;
}

export type DropInput = {
  /** Drives other phones write, live, to sweep: never this phone's own, never a kept (`openAt`) copy. */
  others: ReadonlyArray<{ key: string; drive: Drive }>;
  selfKey: string;
  /** This phone's own album drive: photos the Admin tombstoned are cleared and deleted from it. */
  selfDrive: Drive;
  /** Kept (`openAt`) copies of other phones' drives, each at a fixed version: read-only, so only `clearEveryVersion` runs on them. */
  kept: ReadonlyArray<{ key: string; drive: Drive }>;
  /** Parsed `/removed.json` of the folder drive: "<driveKey>:<id>" -> entry. */
  removed: Readonly<Record<string, unknown>>;
  /** Asked for each of `others` with every path it has now: true keeps all its bytes, also of deleted photos. */
  keepsAll?: (driveKey: string, options: PathsOptions) => boolean;
  /** Runs for each of `others` before any of its bytes go. False leaves them all for a later pass. */
  beforeClear?: (driveKey: string, options: PathsOptions) => Promise<boolean>;
  /** Base names in the album's spool dir; [] when it does not exist. */
  spoolNames: readonly string[];
  /** Drops a photo's spool files and routes. */
  forget(driveKey: string, id: string, ext: string): void;
  /** Deletes one spool file by base name (a leftover `.tmp`). */
  removeSpool(name: string): void;
  log: (event: string, fields: Record<string, unknown>) => void;
  timeoutMs: number;
};

/** `cleared`: ids of other phones' photos whose cached copy was dropped because they left the album. */
export type DropResult = {
  dropped: number;
  cleared: readonly string[];
  /** Keys of `others` whose latest version was read and whose deleted and tombstoned bytes this pass cleared without an error. */
  clearedDrives: ReadonlySet<string>;
  /** The version of each of `others` that this pass left with all its bytes. */
  versions: ReadonlyMap<string, number>;
  /** Some drive was kept whole, as `keepsAll` said. */
  isKept: boolean;
  /** Some drive was left for a later pass, as `beforeClear` said. */
  isPostponed: boolean;
};

type AddDropIdOptions = { driveKey: string; id: string };

function addDropId(dropIds: Map<string, Set<string>>, options: AddDropIdOptions): void {
  const ids = dropIds.get(options.driveKey) ?? new Set<string>();
  ids.add(options.id);
  dropIds.set(options.driveKey, ids);
}

function message(thrown: unknown): string {
  return thrown instanceof Error ? thrown.message : String(thrown);
}

type ClearDroppedOptions = {
  drive: Drive;
  driveKey: string;
  ids: readonly string[];
  timeoutMs: number;
  log: DropInput["log"];
};

/** Clears every version of the dropped photos' bytes on one drive, when the drive can do it. Never rejects. */
async function clearDroppedVersions(options: ClearDroppedOptions): Promise<void> {
  const { drive, driveKey, ids, timeoutMs, log } = options;
  const canClear = drive.clearEveryVersion !== undefined && ids.length > 0;
  if (!canClear) return;
  try {
    const result = await drive.clearEveryVersion?.(ids, { timeoutMs });
    if (result?.[0]) {
      log("error", { where: "dropDeleted", drive: driveKey.slice(0, 8), err: result[0].message });
    }
  } catch (thrown: unknown) {
    log("error", { where: "dropDeleted", drive: driveKey.slice(0, 8), err: message(thrown) });
  }
}

/**
 * Drops what other phones deleted: the stored bytes of files a drive's latest version no longer
 * has, the bytes of photos the Admin tombstoned, and the matching cached copies.
 * Safe to repeat. Never rejects.
 */
export async function dropDeleted(input: DropInput): Promise<DropResult> {
  const { others, selfKey, removed, spoolNames, log, timeoutMs } = input;
  let dropped = 0;
  const cleared = new Set<string>();
  const failed = new Set<string>();
  const have = new Map<string, ReadonlySet<string>>();
  const versions = new Map<string, number>();
  const keptWhole = new Set<string>();
  const postponed = new Set<string>();
  try {
    const byKey = new Map(others.map((o) => [o.key, o.drive]));
    for (const { key, drive } of others) {
      try {
        const [e, r] = await drive.clearDeleted({
          timeoutMs,
          keepsAll: (paths) => input.keepsAll?.(key, { paths }) === true,
          beforeClear: async (paths) => (await input.beforeClear?.(key, { paths })) !== false,
        });
        if (r?.keptAll) keptWhole.add(key);
        if (r?.isPostponed) postponed.add(key);
        if (r?.keptAll || r?.isPostponed) continue;
        if (r?.version !== undefined) versions.set(key, r.version);
        if (e) {
          failed.add(key);
          log("error", { where: "dropDeleted", drive: key.slice(0, 8), err: e.message });
        } else have.set(key, r.paths);
      } catch (thrown: unknown) {
        failed.add(key);
        log("error", { where: "dropDeleted", drive: key.slice(0, 8), err: message(thrown) });
      }
    }

    // Ids the Admin deleted, per drive key: a kept copy at a fixed version still lists them.
    const tombIds = new Map<string, Set<string>>();
    for (const tombKey of Object.keys(removed)) {
      const sep = tombKey.indexOf(":");
      if (sep > 0)
        addDropId(tombIds, { driveKey: tombKey.slice(0, sep), id: tombKey.slice(sep + 1) });
    }
    // Only a kept copy needs this: the adder's own drive and others' latest versions lose the bytes above.
    await Promise.all(
      input.kept.map((target) =>
        clearDroppedVersions({
          drive: target.drive,
          driveKey: target.key,
          ids: [...(tombIds.get(target.key) ?? [])],
          timeoutMs,
          log,
        }),
      ),
    );

    // The Admin's tombstones: the entry still exists on the adder's drive.
    for (const [rk, drive] of byKey) {
      if (postponed.has(rk)) continue;
      const ids: string[] = [];
      for (const tombKey of Object.keys(removed)) {
        if (tombKey.startsWith(`${rk}:`)) ids.push(tombKey.slice(rk.length + 1));
      }
      if (ids.length === 0) continue;
      try {
        for await (const entry of drive.list(DRIVE_PATH_PHOTOS)) {
          const base = entry.path.slice(DRIVE_PATH_PHOTOS.length + 1);
          const id = ids.find((i) => base === i || base.startsWith(`${i}.`));
          if (id === undefined) continue;
          await drive.clear(entry.path);
          await drive.clear(`${DRIVE_PATH_THUMBS}/${id}.jpg`).catch(() => {});
        }
      } catch (thrown: unknown) {
        failed.add(rk);
        log("error", { where: "dropDeleted", drive: rk.slice(0, 8), err: message(thrown) });
      }
    }

    // The Admin deleted this phone's own photo: it leaves the own drive too.
    const ownIds: string[] = [];
    for (const tombKey of Object.keys(removed)) {
      if (tombKey.startsWith(`${selfKey}:`)) ownIds.push(tombKey.slice(selfKey.length + 1));
    }
    if (ownIds.length > 0) {
      try {
        const entries: string[] = [];
        for await (const entry of input.selfDrive.list(DRIVE_PATH_PHOTOS)) entries.push(entry.path);
        for (const entryPath of entries) {
          const base = entryPath.slice(DRIVE_PATH_PHOTOS.length + 1);
          const id = ownIds.find((i) => base === i || base.startsWith(`${i}.`));
          if (id === undefined) continue;
          const thumb = `${DRIVE_PATH_THUMBS}/${id}.jpg`;
          // The photo entry goes last: a pass that stops part way finds it again.
          await input.selfDrive.clear(thumb).catch(() => {});
          await input.selfDrive.del(thumb);
          input.forget(selfKey, id, base.slice(id.length));
          await input.selfDrive.clear(entryPath);
          await input.selfDrive.del(entryPath);
          dropped += 1;
        }
      } catch (thrown: unknown) {
        log("error", { where: "dropDeleted", drive: selfKey.slice(0, 8), err: message(thrown) });
      }
    }

    for (const name of spoolNames) {
      const parsed = parseSpoolName(name);
      if (!parsed) continue;
      const { driveKey, id, ext } = parsed;
      if (driveKey === selfKey) continue;
      const tomb = removed[`${driveKey}:${id}`] !== undefined;
      const paths = have.get(driveKey);
      const drivePath =
        ext === THUMB_EXT ? `${DRIVE_PATH_THUMBS}/${id}.jpg` : `${DRIVE_PATH_PHOTOS}/${id}${ext}`;
      const gone = paths !== undefined && !paths.has(drivePath);
      if (!tomb && !gone) continue;
      try {
        if (name.endsWith(".tmp")) input.removeSpool(name);
        else {
          input.forget(driveKey, id, ext === THUMB_EXT ? "" : ext);
          cleared.add(id);
        }
        dropped += 1;
      } catch (thrown: unknown) {
        log("error", { where: "dropDeleted", photo: id, err: message(thrown) });
      }
    }
    log("photos.dropped", { files: dropped, drives: have.size });
  } catch (thrown: unknown) {
    have.clear();
    log("error", { where: "dropDeleted", err: message(thrown) });
  }
  const clearedDrives = new Set([...have.keys()].filter((key) => !failed.has(key)));
  const isKept = keptWhole.size > 0;
  const isPostponed = postponed.size > 0;
  return { dropped, cleared: [...cleared], clearedDrives, versions, isKept, isPostponed };
}
