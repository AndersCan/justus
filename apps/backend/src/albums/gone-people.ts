/** Who was in an album put away by a version that did not save it: found on this phone's disk. */
import type { Drive, DriveStore } from "../ports/drive-store";

interface GonePeoplePorts {
  drives: Pick<DriveStore, "drivesUnder" | "open" | "release">;
  /** Whose drive this is, by its signed device file. */
  identityOf(drive: Drive): Promise<string | undefined>;
}

interface GoneAlbum {
  /** The newest key only: whoever was removed before has drives under an older one. */
  albumKey: Uint8Array | undefined;
  /** On the Admin's phone: who had not heard of the delete. */
  toDrop: Record<string, { identity?: string }> | undefined;
}

/** Nobody is guessed: a person without a readable device file is left out. Rejects when the disk cannot be read. */
export async function gonePeopleOnDisk(
  ports: GonePeoplePorts,
  album: GoneAlbum,
): Promise<string[]> {
  const { drives, identityOf } = ports;
  const { albumKey, toDrop = {} } = album;
  const people = new Set(Object.values(toDrop).flatMap(({ identity }) => identity ?? []));
  for (const { key } of albumKey ? await drives.drivesUnder(albumKey) : []) {
    const [error, drive] = await drives.open(key, { timeoutMs: 2_000, albumKey });
    if (error) continue;
    const identity = await identityOf(drive);
    if (identity !== undefined) people.add(identity);
    await drives.release(drive);
  }
  return [...people];
}
