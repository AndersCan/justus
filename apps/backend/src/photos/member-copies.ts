/** Where a photo is on the other people's drives of an album, also while one of their phones is off. */
import type { Drive, DriveEntry } from "../ports/drive-store";
import { DRIVE_PATH_PHOTOS, listPhotosInTime } from "./gallery";

interface CopyLookup {
  /** The drives to look in, by key. */
  drives: ReadonlyMap<string, Drive>;
  /** Each drive's entries as the screen last read them whole. */
  lastEntries: ReadonlyMap<string, DriveEntry[]>;
}

interface PhotoCopy {
  /** The drive it is on. */
  key: string;
  /** With its dot; empty when the file has none. */
  ext: string;
}

/** A drive whose list does not come in time counts as the screen shows it: as last read whole, else as far as it is here. */
export async function copiesOf(id: string, lookup: CopyLookup): Promise<PhotoCopy[]> {
  const { drives, lastEntries } = lookup;
  const start = `${DRIVE_PATH_PHOTOS}/${id}`;
  const found = await Promise.all(
    [...drives].map(async ([key, drive]) => {
      const entries = await entriesOf(drive, { last: lastEntries.get(key) });
      const copies: PhotoCopy[] = [];
      for (const { path } of entries) {
        if (path === start || path.startsWith(`${start}.`)) {
          copies.push({ key, ext: path.slice(start.length) });
        }
      }
      return copies;
    }),
  );
  return found.flat();
}

interface EntriesOptions {
  last: DriveEntry[] | undefined;
}

async function entriesOf(drive: Drive, options: EntriesOptions): Promise<DriveEntry[]> {
  const whole = await listPhotosInTime(drive).catch(() => "timeout" as const);
  if (whole !== "timeout") return whole;
  if (options.last) return options.last;
  const older = await listPhotosInTime(drive, { wait: false, older: true }).catch(() => []);
  return older === "timeout" ? [] : older;
}
