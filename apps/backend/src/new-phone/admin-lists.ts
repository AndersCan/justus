/**
 * The lists of an album on the drive of a new phone that took the Admin's place: copied from the lost phone's
 * drive, and later whoever that copy was too old for. Decision in docs/adr/0011-a-lost-phone.md, rules 10 and 12.
 */
import { DRIVE_PATH_DELETED } from "../albums/lifecycle";
import { DRIVE_PATH_REMOVED as DRIVE_PATH_REMOVED_PEOPLE } from "../albums/removed-people";
import {
  DRIVE_PATH_FOLDER,
  DRIVE_PATH_MEMBERS,
  DRIVE_PATH_VIEWERS,
  MAX_PEER_JSON_BYTES,
  MAX_REMOVED_BYTES,
} from "../membership/join";
import {
  type EarlierEntry,
  type EarlierFile,
  parseEarlier,
  parseRegistry,
  parseRemoved,
  parseViewers,
  type RegistryFile,
  type ViewersFile,
} from "../membership/records";
import { FORMER_PATH } from "../photos/holders";
import { DRIVE_PATH_REMOVED as DRIVE_PATH_REMOVED_PHOTOS } from "../photos/gallery";
import type { Drive, OpenResult } from "../ports/drive-store";

const DRIVE_PATH_EARLIER = "/earlier.json";
const READ_MS = 5_000;

interface PeopleOptions {
  /** Whether the old Admin said that the person with that drive is out. */
  isOut(drive: string): boolean;
}

interface CopyOptions extends PeopleOptions {
  to: Drive;
  /** The lost phone's drive as an earlier one of the album, so that its photos stay. */
  earlier: EarlierEntry;
}

export interface CopiedLists {
  earlier: EarlierEntry[];
  /** The drives of everybody on the lost phone's lists. */
  seen: string[];
}

interface PathOptions {
  path: string;
  maxBytes?: number;
}

/** The newest text, or undefined when the drive has none. Throws when it is not on a phone that is on. */
function newest(drive: Drive, options: PathOptions): Promise<string | undefined> {
  const { path, maxBytes = MAX_PEER_JSON_BYTES } = options;
  return drive.readSmall(path, maxBytes, { timeoutMs: READ_MS, older: false });
}

const DELETED_PHOTOS = { path: DRIVE_PATH_REMOVED_PHOTOS, maxBytes: MAX_REMOVED_BYTES };

function errorOf(thrown: unknown): Error {
  return thrown instanceof Error ? thrown : new Error(String(thrown));
}

function withoutOut<Listed>(
  people: Readonly<Record<string, Listed>>,
  options: PeopleOptions,
): Record<string, Listed> {
  return Object.fromEntries(Object.entries(people).filter(([drive]) => !options.isOut(drive)));
}

function bytesOf(file: unknown): Uint8Array {
  return Buffer.from(JSON.stringify(file));
}

/** An error value when a list is not here yet, or the album was deleted: nothing may be led from a part of the lists. */
export async function copyAdminLists(
  from: Drive,
  options: CopyOptions,
): Promise<OpenResult<CopiedLists>> {
  const { to, earlier: lost, isOut } = options;
  try {
    const [members, viewers, earlier, deleted, ...others] = await Promise.all(
      [
        DRIVE_PATH_MEMBERS,
        DRIVE_PATH_VIEWERS,
        DRIVE_PATH_EARLIER,
        DRIVE_PATH_DELETED,
        DRIVE_PATH_FOLDER,
        DRIVE_PATH_REMOVED_PHOTOS,
        DRIVE_PATH_REMOVED_PEOPLE,
        FORMER_PATH,
      ].map((path) => newest(from, { path })),
    );
    if (deleted !== undefined) return [new Error("the album was deleted"), null];
    const [folder] = others;
    // An album nobody joined yet has a name and no list of members. Whoever is missing is added later.
    if (members === undefined && folder === undefined) {
      return [new Error("the album has not arrived yet"), null];
    }
    const asTheyAre = [
      DRIVE_PATH_FOLDER,
      DRIVE_PATH_REMOVED_PHOTOS,
      DRIVE_PATH_REMOVED_PEOPLE,
      FORMER_PATH,
    ];
    for (const [index, path] of asTheyAre.entries()) {
      const text = others[index];
      if (text !== undefined) await to.put(path, Buffer.from(text));
    }
    const before = parseEarlier(earlier ?? null).filter(({ key }) => key !== lost.key);
    const kept: EarlierFile = { version: 1, earlier: [lost, ...before] };
    await to.put(DRIVE_PATH_EARLIER, bytesOf(kept));
    const registry = parseRegistry(members ?? null);
    const viewing = parseViewers(viewers ?? null);
    const viewersFile: ViewersFile = {
      ...viewing,
      viewers: withoutOut(viewing.viewers, { isOut }),
    };
    await to.put(DRIVE_PATH_VIEWERS, bytesOf(viewersFile));
    // Last: a drive with a list of members has the whole copy.
    const membersFile: RegistryFile = {
      ...registry,
      members: withoutOut(registry.members, { isOut }),
    };
    await to.put(DRIVE_PATH_MEMBERS, bytesOf(membersFile));
    const seen = [...Object.keys(registry.members), ...Object.keys(viewing.viewers)];
    return [null, { earlier: kept.earlier, seen: [...new Set(seen)] }];
  } catch (thrown: unknown) {
    return [errorOf(thrown), null];
  }
}

interface MissedOptions extends PeopleOptions {
  to: Drive;
  seen: readonly string[];
}

interface Lists {
  members: RegistryFile["members"];
  viewers: ViewersFile["viewers"];
}

async function listsOn(drive: Drive): Promise<Lists> {
  const [members, viewers] = await Promise.all(
    [DRIVE_PATH_MEMBERS, DRIVE_PATH_VIEWERS].map((path) => newest(drive, { path })),
  );
  return {
    members: parseRegistry(members ?? null).members,
    viewers: parseViewers(viewers ?? null).viewers,
  };
}

function without<Listed>(
  people: Readonly<Record<string, Listed>>,
  taken: Readonly<Record<string, unknown>>,
): Record<string, Listed> {
  return withoutOut(people, { isOut: (drive) => taken[drive] !== undefined });
}

/**
 * Adds whom the copy was too old for, takes over a role the old Admin changed after it, and hides the photos the
 * old Admin had deleted by then. Resolves to everybody whose place is as the old lists had it; the same list when
 * nothing changed. Whose role was changed on the new phone is on the new lists and not among those.
 */
export async function takeMissed(
  from: Drive,
  options: MissedOptions,
): Promise<OpenResult<readonly string[]>> {
  const { to, seen, isOut } = options;
  try {
    const [old, own, photos] = await Promise.all([
      listsOn(from),
      listsOn(to),
      newest(from, DELETED_PHOTOS),
    ]);
    const known = new Set(seen);
    /** Whether the old lists still say what the place of that drive is. */
    function isTheirs(drive: string, here: Readonly<Record<string, unknown>>): boolean {
      if (isOut(drive)) return false;
      if (known.has(drive)) return here[drive] !== undefined;
      // Whoever was on the copy and is not on the new lists was taken off there.
      return own.members[drive] === undefined && own.viewers[drive] === undefined;
    }
    // In both: a change that stopped halfway, and the list of members counts.
    const oldViewers = without(old.viewers, old.members);
    const members = withoutOut(old.members, { isOut: (drive) => !isTheirs(drive, own.viewers) });
    const viewers = withoutOut(oldViewers, { isOut: (drive) => !isTheirs(drive, own.members) });
    await hideDeleted(to, { text: photos ?? null });
    const added = [...Object.keys(members), ...Object.keys(viewers)];
    if (added.length === 0) return [null, seen];
    // On both lists for a moment, never on none.
    const listed: ViewersFile = { version: 1, viewers: { ...own.viewers, ...viewers } };
    if (Object.keys(viewers).length > 0) await to.put(DRIVE_PATH_VIEWERS, bytesOf(listed));
    const registry: RegistryFile = {
      version: 1,
      members: { ...without(own.members, viewers), ...members },
    };
    await to.put(DRIVE_PATH_MEMBERS, bytesOf(registry));
    const left: ViewersFile = { version: 1, viewers: without(listed.viewers, members) };
    const isSomebodyOff = Object.keys(members).some((drive) => listed.viewers[drive] !== undefined);
    if (isSomebodyOff) await to.put(DRIVE_PATH_VIEWERS, bytesOf(left));
    return [null, [...new Set([...seen, ...added])]];
  } catch (thrown: unknown) {
    return [errorOf(thrown), null];
  }
}

interface HideOptions {
  /** The old Admin's list of deleted photos. */
  text: string | null;
}

async function hideDeleted(to: Drive, options: HideOptions): Promise<void> {
  const theirs = parseRemoved(options.text);
  const own = parseRemoved((await newest(to, DELETED_PHOTOS)) ?? null);
  if (Object.keys(theirs).every((photo) => own[photo] !== undefined)) return;
  await to.put(DRIVE_PATH_REMOVED_PHOTOS, bytesOf({ version: 1, removed: { ...theirs, ...own } }));
}
