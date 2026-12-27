export interface AloneOptions<T> {
  timeoutMs: number;
  work: () => Promise<T>;
}

export type AloneResult<T> = { kind: "done"; value: T } | { kind: "busy" };

export interface Download {
  /** Resolves once `alone` wants the path: what the download answers then is no longer waited for. */
  stopped: Promise<void>;
  isStopped(): boolean;
  /** What ends the fetch itself; `alone` waits for it. Runs at once when the download was stopped before. */
  onStop(stop: () => Promise<unknown>): void;
  end(): void;
}

/** What goes on with each file of one drive, shared by the live drive and every copy of it at a version. */
export interface PathUses {
  /** Set while a file is held for `alone`: a new read waits for it, looks again, then calls `enter`. */
  held(path: string): Promise<void> | undefined;
  /** A read of `path` begins; the function it returns ends it. */
  enter(path: string): () => void;
  download(path: string): Download;
  /**
   * Runs `options.work` with no read of `path` under way: stops its downloads, waits for its other reads, and holds
   * new ones back until the work is done. "busy": they outlasted `timeoutMs`, and the work did not run.
   */
  alone<T>(path: string, options: AloneOptions<T>): Promise<AloneResult<T>>;
}

interface Signal {
  comes: Promise<void>;
  give(): void;
}

function newSignal(): Signal {
  let give = () => {};
  const comes = new Promise<void>((resolve) => {
    give = resolve;
  });
  return { comes, give };
}

/** True when `work` ended within `ms`. */
async function endsWithin(work: Promise<unknown>, ms: number): Promise<boolean> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<false>((resolve) => {
    timer = setTimeout(resolve, ms, false);
  });
  try {
    return await Promise.race([work.then(() => true), late]);
  } finally {
    clearTimeout(timer);
  }
}

/** A set for each path; a path without members takes no memory. */
class PathSets<T> {
  readonly #sets = new Map<string, Set<T>>();

  add(path: string, member: T): () => void {
    const set = this.#sets.get(path) ?? new Set<T>();
    this.#sets.set(path, set);
    set.add(member);
    return () => {
      set.delete(member);
      if (set.size === 0 && this.#sets.get(path) === set) this.#sets.delete(path);
    };
  }

  of(path: string): T[] {
    return [...(this.#sets.get(path) ?? [])];
  }
}

export function createPathUses(): PathUses {
  const reads = new PathSets<Promise<void>>();
  const downloads = new PathSets<() => Promise<unknown>>();
  const holds = new Map<string, Promise<void>>();

  function enter(path: string): () => void {
    const read = newSignal();
    const leave = reads.add(path, read.comes);
    return () => {
      leave();
      read.give();
    };
  }

  return {
    held: (path) => holds.get(path),
    enter,
    download(path) {
      const signal = newSignal();
      let isStopped = false;
      let stopFetch: () => Promise<unknown> = () => Promise.resolve();
      const end = downloads.add(path, () => {
        isStopped = true;
        signal.give();
        return stopFetch();
      });
      return {
        stopped: signal.comes,
        isStopped: () => isStopped,
        onStop(stop) {
          stopFetch = stop;
          if (isStopped) stop().catch(() => {});
        },
        end,
      };
    },
    async alone<T>(path: string, options: AloneOptions<T>) {
      const deadline = Date.now() + options.timeoutMs;
      const left = () => Math.max(0, deadline - Date.now());
      for (let hold = holds.get(path); hold; hold = holds.get(path)) {
        if (!(await endsWithin(hold, left()))) return { kind: "busy" };
      }
      const hold = newSignal();
      holds.set(path, hold.comes);
      try {
        const stopping = downloads.of(path).map((stop) => stop());
        const ending = Promise.allSettled([...stopping, ...reads.of(path)]);
        if (!(await endsWithin(ending, left()))) return { kind: "busy" };
        return { kind: "done", value: await options.work() };
      } finally {
        holds.delete(path);
        hold.give();
      }
    },
  };
}
