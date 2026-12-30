/**
 * Sharing: whether a person may save and share what others added to the album. The Admin sets it, as
 * `isSharingOff` on the person's entry in `/members.json` or `/viewers.json`; no field means it is on. Ports only
 * (ADR 0002). Decision in docs/adr/0012-sharing-per-person.md.
 */
import { errText } from "../p2p-log.ts";
import type { Drive } from "../ports/drive-store";
import { DRIVE_PATH_MEMBERS, DRIVE_PATH_VIEWERS } from "./join";
import type { RegistryFile, ViewersFile } from "./records";
import type { ViewerResult } from "./viewers";

/** The two lists of an album's people. */
export interface SharingLists {
  registry: RegistryFile;
  viewers: ViewersFile;
}

interface SharingOfOptions {
  /** The drives of one person, under their keys in lower case. */
  keys: readonly string[];
}

/**
 * - no key is on a list -> undefined
 * - a listed key has Sharing off -> true, also when another one of `keys` has it on
 * - every listed key has it on -> false
 * - a key on both lists (a role change that stopped halfway) -> only its entry in the registry counts
 */
export function isSharingOffFor(
  lists: SharingLists,
  options: SharingOfOptions,
): boolean | undefined {
  const listed = options.keys.flatMap((key) => {
    const entry = lists.registry.members[key] ?? lists.viewers.viewers[key];
    return entry ? [entry] : [];
  });
  if (listed.length === 0) return undefined;
  return listed.some((entry) => entry.isSharingOff === true);
}

interface WithSharingOptions {
  /** The drives of the person, under their keys in lower case. */
  keys: readonly string[];
  isOff: boolean;
}

/** The entries under `keys` with Sharing set to `isOff`, and whether any of them had to change. */
function withSharing<Entry extends { isSharingOff?: true }>(
  entries: Record<string, Entry>,
  options: WithSharingOptions,
): { next: Record<string, Entry>; changed: boolean } {
  const { keys, isOff } = options;
  const next = { ...entries };
  let changed = false;
  for (const key of keys) {
    const entry = entries[key];
    if (!entry || (entry.isSharingOff === true) === isOff) continue;
    next[key] = { ...entry, isSharingOff: isOff ? true : undefined };
    changed = true;
  }
  return { next, changed };
}

export interface SetSharingOptions extends SharingLists {
  /** Every drive of the person, under their keys in lower case. */
  keys: readonly string[];
  isOn: boolean;
}

/**
 * Admin only: turns Sharing on or off on every entry of the person. The inputs are not changed.
 * - no key is on a list -> [{ kind: "no-such-member" }, null], and nothing is written
 * - off -> `isSharingOff: true` on each listed key; on -> the field is gone from each. All else in the entries, `keptVersion`, `color` and `addedAt` too, stays
 * - a key on both lists -> changed on both
 * - a list in which nothing changes -> not written, and returned as it was
 * - a write that throws -> [{ kind: "write-failed", message }, null]
 * - done -> [null, the lists as they are now]
 */
export async function setSharing(
  folderDrive: Drive,
  options: SetSharingOptions,
): Promise<ViewerResult<SharingLists>> {
  const { registry, viewers, keys, isOn } = options;
  const isListed = keys.some((key) => registry.members[key] || viewers.viewers[key]);
  if (!isListed) return [{ kind: "no-such-member", message: "No such member" }, null];
  const isOff = !isOn;
  const inRegistry = withSharing(registry.members, { keys, isOff });
  const inViewers = withSharing(viewers.viewers, { keys, isOff });
  const next: SharingLists = {
    registry: inRegistry.changed ? { ...registry, members: inRegistry.next } : registry,
    viewers: inViewers.changed ? { ...viewers, viewers: inViewers.next } : viewers,
  };
  const failure = await writeChanged(folderDrive, {
    next,
    registryChanged: inRegistry.changed,
    viewersChanged: inViewers.changed,
  }).then(
    () => undefined,
    (thrown: unknown) => errText(thrown),
  );
  if (failure !== undefined) return [{ kind: "write-failed", message: failure }, null];
  return [null, next];
}

interface WriteChangedOptions {
  next: SharingLists;
  registryChanged: boolean;
  viewersChanged: boolean;
}

/** Writes the lists that changed, the registry first. */
async function writeChanged(folderDrive: Drive, options: WriteChangedOptions): Promise<void> {
  const { next, registryChanged, viewersChanged } = options;
  if (registryChanged) {
    await folderDrive.put(DRIVE_PATH_MEMBERS, Buffer.from(JSON.stringify(next.registry)));
  }
  if (viewersChanged) {
    await folderDrive.put(DRIVE_PATH_VIEWERS, Buffer.from(JSON.stringify(next.viewers)));
  }
}
