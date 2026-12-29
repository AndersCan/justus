import { errText } from "../p2p-log.ts";
import type { Drive } from "../ports/drive-store.ts";
import type { Files } from "../ports/files.ts";

/** Test builds before 2.0 made JPEGs for each other, and stored them in their drives under `/made`. No release did. */

const MADE_DIR = "/made";
const LISTS = ["converted.json", "convert-refusals.json"];
const READS_END_MS = 2_000;

export interface OldListsOptions {
  fs: Files;
  storageDir: string;
}

export function deleteOldLists(options: OldListsOptions): void {
  const { fs, storageDir } = options;
  for (const name of LISTS) fs.rmSync(`${storageDir}/${name}`, { force: true });
}

export interface OldDrives {
  own: Drive;
  others: Iterable<Drive>;
}

interface DeleteBytesOptions {
  /** Its entries go as well. */
  isOwn: boolean;
}

async function deleteBytes(drive: Drive, options: DeleteBytesOptions): Promise<void> {
  for await (const { path } of drive.list(MADE_DIR, { wait: false })) {
    const cleared = await drive.clearWhenIdle(path, { timeoutMs: READS_END_MS });
    if (options.isOwn && cleared === "cleared") await drive.del(path);
  }
}

/** Deletes such files from this phone, and from its own drive for everybody. Never rejects. */
export async function deleteOldMade(options: OldDrives): Promise<void> {
  const { own, others } = options;
  for (const drive of [own, ...others]) {
    await deleteBytes(drive, { isOwn: drive === own }).catch((error: unknown) => {
      console.error(`[justus] old JPEGs not deleted: ${errText(error)}`);
    });
  }
}
