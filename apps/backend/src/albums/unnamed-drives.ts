/**
 * On the Admin's phone it is known whose each drive on an album's lists is: an accept saves it. In an album from
 * v0.6.0, which saved nothing, a drive can be left of which nothing says so. It is taken off the lists once, with all
 * others like it, as long as nobody can say who gets the album by it. Decision in docs/adr/0006-remove-by-list.md.
 */
import { DRIVE_PATH_MEMBERS, DRIVE_PATH_VIEWERS } from "../membership/join";
import type { EarlierEntry, EarlierFile } from "../membership/records";
import { addRemovedPerson } from "./removed-people";
import type { AlbumLists } from "../photos/copies-on-lists";
import type { Drive } from "../ports/drive-store";
import { errText, type P2pLog } from "../p2p-log";

const DRIVE_PATH_EARLIER = "/earlier.json";

export interface TakeOffUnnamedOptions {
  /** The newest lists there are. */
  lists: AlbumLists;
  /** The listed drives to take off. */
  unnamed: readonly string[];
  /** The album key that a drive on the lists opens with. */
  keyIdOf(key: string): string | undefined;
  log: P2pLog;
}

/**
 * Takes the drives off both lists. The photos on them stay in the album: it goes on reading them from its earlier
 * drives. Done again after a stop halfway, it does what is left. Resolves to the earlier drives, or to why it failed.
 */
export async function takeOffUnnamed(
  folderDrive: Drive,
  options: TakeOffUnnamedOptions,
): Promise<[string, null] | [null, EarlierEntry[]]> {
  const { lists, unnamed, log } = options;
  const earlier = earlierWith(options);
  const members = without(lists.members, unnamed);
  const viewers = without(lists.viewers, unnamed);
  try {
    // First, so that no phone reads the album without their photos.
    const file: EarlierFile = { version: 1, earlier };
    await folderDrive.put(DRIVE_PATH_EARLIER, bytesOf(file));
    for (const key of unnamed) {
      const [error] = await addRemovedPerson(folderDrive, { key, log });
      if (error) return [error.reason, null];
    }
    await folderDrive.put(DRIVE_PATH_MEMBERS, bytesOf({ version: 1, members }));
    await folderDrive.put(DRIVE_PATH_VIEWERS, bytesOf({ version: 1, viewers }));
    return [null, earlier];
  } catch (thrown: unknown) {
    return [errText(thrown), null];
  }
}

function earlierWith(options: TakeOffUnnamedOptions): EarlierEntry[] {
  const { lists, unnamed, keyIdOf } = options;
  const { earlier } = lists;
  const known = new Set(earlier.map(({ key }) => key));
  const added = unnamed.flatMap((key): EarlierEntry[] => {
    const member = lists.members[key];
    const viewer = lists.viewers[key];
    // A Viewer who never could add has no photos.
    const hasPhotos = member !== undefined || viewer?.keptVersion !== undefined;
    if (known.has(key) || !hasPhotos) return [];
    const { name = "" } = member ?? viewer ?? {};
    const keptVersion = member === undefined ? viewer?.keptVersion : undefined;
    const keyId = keyIdOf(key);
    return [
      {
        key,
        name,
        ...(keptVersion !== undefined && { keptVersion }),
        ...(keyId !== undefined && { keyId }),
      },
    ];
  });
  return [...earlier, ...added];
}

function without<Entry>(
  list: Readonly<Record<string, Entry>>,
  keys: readonly string[],
): Record<string, Entry> {
  return Object.fromEntries(Object.entries(list).filter(([key]) => !keys.includes(key)));
}

function bytesOf(file: unknown): Buffer {
  return Buffer.from(JSON.stringify(file));
}
