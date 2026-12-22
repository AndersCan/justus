import type { Drive } from "../ports/drive-store";
import { PHOTO_DIRS } from "./lifecycle";

/** Free space left alone on top of the copy, so the phone does not end full. */
export const SPARE_BYTES = 64 * 1024 * 1024;

export interface MoveSpace {
  neededBytes: number;
  freeBytes: number;
}

export interface MoveSpaceOptions {
  /** Each drive whose photos are copied, with the ids that stay behind. */
  sources: ReadonlyArray<{ drive: Drive; without?: ReadonlySet<string> }>;
  /** Free bytes where the drives are stored; undefined when the phone does not say. */
  freeBytes: () => number | undefined;
}

/** File name without its extension: "/photos/<id>.jpg" gives "<id>". */
function idOf(name: string): string {
  const slash = name.lastIndexOf("/");
  const base = slash === -1 ? name : name.slice(slash + 1);
  const dot = base.lastIndexOf(".");
  return dot <= 0 ? base : base.slice(0, dot);
}

/** What is missing for a second copy of the album's photos, or undefined when it fits. */
export async function missingMoveSpace(options: MoveSpaceOptions): Promise<MoveSpace | undefined> {
  const free = options.freeBytes();
  if (free === undefined) return undefined;

  let sum = 0;
  for (const source of options.sources) {
    for (const dir of PHOTO_DIRS) {
      try {
        for await (const entry of source.drive.list(dir, { wait: false })) {
          if (source.without?.has(idOf(entry.path))) continue;
          sum += entry.size;
        }
      } catch {
        // An unreadable source is not a reason to refuse: keep what was listed so far.
      }
    }
  }

  if (sum === 0) return undefined;
  const neededBytes = sum + SPARE_BYTES;
  return free < neededBytes ? { neededBytes, freeBytes: free } : undefined;
}

/** Free bytes for this app on the disk that holds `dir`; undefined when it cannot be read. */
export function freeBytesIn(
  fs: { statfsSync(path: string): { bavail: number | bigint; bsize: number | bigint } },
  dir: string,
): number | undefined {
  try {
    const stat = fs.statfsSync(dir);
    const bytes = Number(stat.bavail) * Number(stat.bsize);
    return Number.isFinite(bytes) ? bytes : undefined;
  } catch {
    return undefined;
  }
}
