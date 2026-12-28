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
}

/** The newest text, or undefined when the drive has none. Throws when it is not on a phone that is on. */
function newest(drive: Drive, options: PathOptions): Promise<string | undefined> {
  const { path } = options;
  return drive.readSmall(path, MAX_PEER_JSON_BYTES, { timeoutMs: READ_MS, older: false });
}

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

/**
 * Adds whom the copy was too old for, and hides the photos the old Admin had deleted by then. Resolves to
 * everybody seen on the old lists now; the same list when there is nobody new.
 */
export async function takeMissed(
  from: Drive,
  options: MissedOptions,
): Promise<OpenResult<readonly string[]>> {
  const { to, seen, isOut } = options;
  try {
    const [members, viewers, photos] = await Promise.all(
      [DRIVE_PATH_MEMBERS, DRIVE_PATH_VIEWERS, DRIVE_PATH_REMOVED_PHOTOS].map((path) => {
        return newest(from, { path });
      }),
    );
    const known = new Set(seen);
    // Whoever was on the copy and is not on the new lists was taken off there.
    function isMissed(drive: string): boolean {
      return !known.has(drive) && !isOut(drive);
    }
    const missedMembers = Object.entries(parseRegistry(members ?? null).members).filter(([drive]) =>
      isMissed(drive),
    );
    const missedViewers = Object.entries(parseViewers(viewers ?? null).viewers).filter(([drive]) =>
      isMissed(drive),
    );
    await hideDeleted(to, { text: photos ?? null });
    if (missedViewers.length > 0) {
      const file = parseViewers((await newest(to, { path: DRIVE_PATH_VIEWERS })) ?? null);
      const listed = { ...Object.fromEntries(missedViewers), ...file.viewers };
      await to.put(DRIVE_PATH_VIEWERS, bytesOf({ ...file, viewers: listed }));
    }
    if (missedMembers.length > 0) {
      const file = parseRegistry((await newest(to, { path: DRIVE_PATH_MEMBERS })) ?? null);
      const listed = { ...Object.fromEntries(missedMembers), ...file.members };
      await to.put(DRIVE_PATH_MEMBERS, bytesOf({ ...file, members: listed }));
    }
    const added = [...missedMembers, ...missedViewers].map(([drive]) => drive);
    return [null, added.length === 0 ? seen : [...new Set([...seen, ...added])]];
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
  const own = parseRemoved((await newest(to, { path: DRIVE_PATH_REMOVED_PHOTOS })) ?? null);
  if (Object.keys(theirs).every((photo) => own[photo] !== undefined)) return;
  await to.put(DRIVE_PATH_REMOVED_PHOTOS, bytesOf({ version: 1, removed: { ...theirs, ...own } }));
}
