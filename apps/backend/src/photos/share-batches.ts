import type { RangeStream } from "../ports/drive-store.ts";
import type { Files, Paths } from "../ports/files.ts";
import { type CancelSwitch, createCancelSwitch } from "../video/cancel-switch.ts";

export interface ShareBatchesDeps {
  /** `<cacheDir>/shared-out`. The files of a share are in `<dir>/<batch>/`. */
  dir: string;
  /** Writes the stream to the path and answers with the byte count. */
  writeFile(source: RangeStream, to: string): Promise<number>;
  fs: Pick<Files, "rmSync">;
  path: Pick<Paths, "join">;
}

/** One piece of work for a share. */
export interface ShareRun {
  isCancelled(): boolean;
  /** As the `writeFile` of the deps. It rejects as soon as the share is cancelled. */
  writeFile(source: RangeStream, to: string): Promise<number>;
}

export interface ShareCancelled {
  kind: "cancelled";
}

export interface ShareBatches {
  /** Does the work, unless the share is cancelled: that ends the wait at once, whatever the work waits for. */
  run<T>(batch: string, work: (run: ShareRun) => Promise<T>): Promise<T | ShareCancelled>;
  /** Stops the work for this share, now and later, and clears its files. False for what cannot name a share. */
  cancel(batch: string): boolean;
}

const CANCELLED: ShareCancelled = { kind: "cancelled" };

/** Whether this can name a share, and so a folder. */
export function isBatchName(batch: unknown): batch is string {
  return typeof batch === "string" && /^[a-z0-9-]{1,64}$/.test(batch);
}

export function createShareBatches(deps: ShareBatchesDeps): ShareBatches {
  const { dir, fs, path } = deps;
  const running = new Map<string, Set<CancelSwitch>>();
  /** Kept until the app ends: a photo of a cancelled share can still be asked for. */
  const cancelled = new Set<string>();

  function clearFiles(batch: string): void {
    try {
      fs.rmSync(path.join(dir, batch), { recursive: true, force: true });
    } catch {
      // The next share clears it.
    }
  }

  function startRun(batch: string): CancelSwitch {
    const cancelSwitch = createCancelSwitch();
    const switches = running.get(batch) ?? new Set();
    running.set(batch, switches.add(cancelSwitch));
    return cancelSwitch;
  }

  interface EndOptions {
    cancelSwitch: CancelSwitch;
  }

  function endRun(batch: string, options: EndOptions): void {
    const { cancelSwitch } = options;
    const switches = running.get(batch);
    switches?.delete(cancelSwitch);
    if (switches?.size === 0) running.delete(batch);
    // Again: a file that was open at the cancel can have stayed.
    if (cancelSwitch.isCancelled()) clearFiles(batch);
  }

  function writerFor(cancelSwitch: CancelSwitch): ShareRun["writeFile"] {
    return async (source, to) => {
      if (cancelSwitch.isCancelled()) {
        source.destroy();
        throw new Error("the share is cancelled");
      }
      // With an error: a stream that only closes would leave the writer waiting.
      void cancelSwitch.whenCancelled.then(() =>
        source.destroy(new Error("the share is cancelled")),
      );
      return deps.writeFile(source, to);
    };
  }

  return {
    async run(batch, work) {
      if (cancelled.has(batch)) return CANCELLED;
      const cancelSwitch = startRun(batch);
      const { isCancelled, whenCancelled } = cancelSwitch;
      const done = work({ isCancelled, writeFile: writerFor(cancelSwitch) }).finally(() =>
        endRun(batch, { cancelSwitch }),
      );
      const first = await Promise.race([done, whenCancelled.then(() => CANCELLED)]);
      return isCancelled() ? CANCELLED : first;
    },
    cancel(batch) {
      if (!isBatchName(batch)) return false;
      cancelled.add(batch);
      for (const cancelSwitch of running.get(batch) ?? []) cancelSwitch.cancel();
      clearFiles(batch);
      return true;
    },
  };
}
