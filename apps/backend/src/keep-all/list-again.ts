/**
 * Lists albums again with no page open, on a computer that keeps them in full: a listing is what
 * starts a fetch. Ports only: no photo-store.
 */
import type { GalleryLog } from "../photos/gallery";
import { errText, short } from "../p2p-log";

/** Changes this close together share one listing. */
export const LIST_AGAIN_MS = 2_000;

export interface ListAgainOptions {
  /** Lists one album. Asked for one album at a time. */
  list: (albumId: string) => Promise<void>;
  log: GalleryLog;
}

export interface ListAgain {
  /** The album changed: it is listed within `LIST_AGAIN_MS`, or after the listings that run now. */
  soon: (albumId: string) => void;
  stop: () => void;
}

/**
 * - The wait starts at the first change and no later one moves it, so an album that keeps growing is still listed.
 * - An album that changes while it is listed is listed once more, after a new wait.
 * - A listing that fails is logged; the album's next change lists it again.
 */
export function createListAgain(options: ListAgainOptions): ListAgain {
  const { list, log } = options;
  const due = new Set<string>();
  let timer: ReturnType<typeof setTimeout> | undefined;
  let isListing = false;
  let isStopped = false;

  function wait(): void {
    const isBusy = isListing || timer !== undefined;
    const isIdle = isStopped || due.size === 0;
    if (isBusy || isIdle) return;
    timer = setTimeout(() => void listDue(), LIST_AGAIN_MS);
  }

  async function listDue(): Promise<void> {
    timer = undefined;
    isListing = true;
    const albumIds = [...due];
    due.clear();
    for (const albumId of albumIds) {
      if (isStopped) return;
      try {
        await list(albumId);
      } catch (thrown: unknown) {
        log("error", { where: "keepAll.list", folder: short(albumId), err: errText(thrown) });
      }
    }
    isListing = false;
    wait();
  }

  return {
    soon(albumId) {
      due.add(albumId);
      wait();
    },
    stop() {
      isStopped = true;
      clearTimeout(timer);
    },
  };
}
