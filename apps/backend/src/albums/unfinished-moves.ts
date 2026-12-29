/**
 * Up to v1.4.0 an album could move to new drives, named meanwhile in a small file next to the saved state.
 * A move that was cut short left the file, so the next start deletes those drives and then the file;
 * the saved state says which are in use.
 */
import type { Files } from "../ports/files";

const PREFIX = "unfinished-move-";
const TARGET = /^([0-9a-f]{64}) ([0-9a-f]{64})$/;

/** A drive a move filled, with the album key that opens it: without the key only its file index can be deleted, not the photos. */
export interface MoveTarget {
  driveKey: string;
  albumKey: string;
}

/** Whether the file is one of these. */
export function isUnfinishedMove(name: string): boolean {
  return name.startsWith(PREFIX);
}

type MarkFiles = Pick<Files, "existsSync" | "readFileSync" | "readdirSync" | "unlinkSync">;

export interface UnfinishedMovesOptions {
  /** The folder the saved state is in. */
  dir: string;
  join: (dir: string, name: string) => string;
}

export interface UnfinishedMoves {
  /** Albums with a move that did not finish. */
  albums(): string[];
  /** The drives named for the album; none when the file is missing or cannot be read. */
  targetsOf(albumId: string): MoveTarget[];
  /** The album uses the drives, or they are deleted. Throws when the file is still there. */
  forget(albumId: string): void;
}

export function unfinishedMoves(fs: MarkFiles, options: UnfinishedMovesOptions): UnfinishedMoves {
  const { dir, join } = options;

  function fileOf(albumId: string): string {
    return join(dir, `${PREFIX}${albumId}`);
  }

  function targetsOf(albumId: string): MoveTarget[] {
    const file = fileOf(albumId);
    if (!fs.existsSync(file)) return [];
    const targets: MoveTarget[] = [];
    for (const line of String(fs.readFileSync(file)).split("\n")) {
      // A line cut off by a kill does not match.
      const [, driveKey, albumKey] = TARGET.exec(line) ?? [];
      if (driveKey !== undefined && albumKey !== undefined) targets.push({ driveKey, albumKey });
    }
    return targets;
  }

  return {
    targetsOf,
    albums() {
      const albumIds: string[] = [];
      for (const name of fs.readdirSync(dir)) {
        if (isUnfinishedMove(String(name))) albumIds.push(String(name).slice(PREFIX.length));
      }
      return albumIds;
    },
    forget(albumId) {
      const file = fileOf(albumId);
      if (fs.existsSync(file)) fs.unlinkSync(file);
    },
  };
}
