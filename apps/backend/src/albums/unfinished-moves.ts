/**
 * Remembers, in a small file per album next to the saved state, the drives a move is filling. The
 * file goes once the move ended and the drives the album does not use are deleted. A move cut short
 * by a kill leaves the file, so the next start deletes them; the saved state says which are in use.
 */
import type { Files } from "../ports/files";

const PREFIX = "unfinished-move-";
const TARGET = /^([0-9a-f]{64}) ([0-9a-f]{64})$/;

/** A drive a move fills, with the album key that opens it: without the key only its file index can be deleted, not the photos. */
export interface MoveTarget {
  driveKey: string;
  albumKey: string;
}

/** Whether the file is one of these. */
export function isUnfinishedMove(name: string): boolean {
  return name.startsWith(PREFIX);
}

type MarkFiles = Pick<
  Files,
  "existsSync" | "readFileSync" | "readdirSync" | "unlinkSync" | "writeFileSync"
>;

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
  /** Names more drives for the album. Throws when that cannot be saved: do not open them then. */
  add(albumId: string, options: { targets: readonly MoveTarget[] }): void;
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
    add(albumId, { targets }) {
      const all = [...targetsOf(albumId), ...targets];
      const lines = all.map((target) => `${target.driveKey} ${target.albumKey}`);
      fs.writeFileSync(fileOf(albumId), lines.join("\n"));
    },
    forget(albumId) {
      const file = fileOf(albumId);
      if (fs.existsSync(file)) fs.unlinkSync(file);
    },
  };
}
