/** Looks for the photos that were left out of an album, one run per album at a time. */

interface Run {
  /** The end of this phone's return, which the run waits for. Unset for a later look. */
  after?: Promise<unknown>;
}

interface Runs {
  now: Run;
  next?: Run;
}

export interface ReturnRunPorts<Album extends object> {
  /** One look at all photos that were left out. Never rejects. */
  bringBack(album: Album): Promise<void>;
  /** The first run after a return ended, so what is still left out can be told. */
  onReturned(album: Album): void;
}

export interface ReturnRuns<Album extends object> {
  /** Starts a run, or one more after the one that is going: a phone that connects midway can have other photos. */
  start(album: Album, options?: Run): Promise<void>;
  /** This phone just came back, and its first run has not ended. */
  isReturning(album: Album): boolean;
}

export function createReturnRuns<Album extends object>(
  ports: ReturnRunPorts<Album>,
): ReturnRuns<Album> {
  const going = new WeakMap<Album, Runs>();

  async function runOnce(album: Album, runs: Runs): Promise<void> {
    const { after } = runs.now;
    // Whether the return went well is said where it ran.
    await Promise.allSettled([after]);
    await ports.bringBack(album);
    if (runs.next) {
      going.set(album, { now: runs.next });
    } else {
      going.delete(album);
    }
    if (after) ports.onReturned(album);
  }

  return {
    async start(album, options = {}) {
      const already = going.get(album);
      if (already) {
        already.next = { after: options.after ?? already.next?.after };
        return;
      }
      going.set(album, { now: options });
      for (let runs = going.get(album); runs; runs = going.get(album)) await runOnce(album, runs);
    },
    isReturning(album) {
      const runs = going.get(album);
      return runs?.now.after !== undefined || runs?.next?.after !== undefined;
    },
  };
}
