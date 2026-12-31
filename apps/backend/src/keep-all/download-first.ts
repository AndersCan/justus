/** What a person wants first of an album this phone keeps in full, and when a run has to make way for it. */
import type { FileToKeep } from "./keep-files";

interface RunOptions {
  videosFirst: boolean;
}

/** Kept in memory only: after a restart the usual order holds again. */
export interface DownloadFirst {
  /**
   * Ids to fetch before all others, in this order.
   * - `put(id)` -> `id` comes first, then the file under way (when a run fetches another one), then the ids from
   *   before in their order, each id once.
   */
  ids(): readonly string[];
  /** See `ids`. The run that goes on may try `id` again, also when it gave up on it before. */
  put(id: string): void;
  /** A run starts: nothing is under way or tried yet, and it is not overtaken. */
  runStarts(options: RunOptions): void;
  /** The run starts on `file`: it is under way now, and tried. */
  fileStarts(file: FileToKeep): void;
  /**
   * The album was listed again while a run goes on; `files` is what would be fetched now, in order. Decides anew
   * whether the run is overtaken. Files this run tried already do not count, else two would stop each other in
   * turns; "the first" is the first of the others, or the file under way when that comes before them:
   * - there is none, or it is under way -> no.
   * - the first is one of `ids` -> yes.
   * - `videosFirst`, the first is a video and the file under way is not -> yes.
   * - `videosFirst` is not what it was when the run started -> yes.
   * - else -> no.
   * A tried file that `files` lacks counts as not tried from now on: nobody had it for a while, so once somebody
   * has it again it may overtake.
   */
  listed(files: readonly FileToKeep[], options: RunOptions): void;
  /** Whether the run has to end now, so that the next one starts with what is first. */
  isOvertaken(): boolean;
  /** The run ended: nothing is under way, nothing is overtaken. */
  runEnds(): void;
}

export function createDownloadFirst(): DownloadFirst {
  let order: readonly string[] = [];
  let underWay: FileToKeep | undefined;
  let tried = new Set<string>();
  let isRunOvertaken = false;
  let startedVideosFirst = false;

  function overtakes(files: readonly FileToKeep[], options: RunOptions): boolean {
    const first = files.find(({ id }) => id === underWay?.id || !tried.has(id));
    if (first === undefined || first.id === underWay?.id) {
      return false;
    }
    if (order.includes(first.id)) {
      return true;
    }
    const isVideoOverFile = first.isVideo && underWay?.isVideo !== true;
    if (options.videosFirst && isVideoOverFile) {
      return true;
    }
    return options.videosFirst !== startedVideosFirst;
  }

  return {
    ids() {
      return order;
    },
    put(id: string) {
      tried.delete(id);
      const before = underWay === undefined || underWay.id === id ? [id] : [id, underWay.id];
      order = [...before, ...order.filter((other) => !before.includes(other))];
    },
    runStarts(options: RunOptions) {
      underWay = undefined;
      tried = new Set();
      isRunOvertaken = false;
      startedVideosFirst = options.videosFirst;
    },
    fileStarts(file: FileToKeep) {
      underWay = file;
      tried.add(file.id);
    },
    listed(files: readonly FileToKeep[], options: RunOptions) {
      tried = new Set([...tried].filter((id) => files.some((file) => file.id === id)));
      isRunOvertaken = overtakes(files, options);
    },
    isOvertaken() {
      return isRunOvertaken;
    },
    runEnds() {
      underWay = undefined;
      isRunOvertaken = false;
    },
  };
}
