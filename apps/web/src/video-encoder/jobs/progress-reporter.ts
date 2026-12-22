export interface ProgressReporterOptions {
  now(): number;
  onPercent(percent: number): void;
}

export interface ProgressReporter {
  /** From 0 to 1. */
  update(fraction: number): void;
  finish(): void;
}

const MIN_INTERVAL_MS = 250;
const DONE = 100;

/** Whole numbers that only rise, at most four a second. 100 means the file is ready. */
export function createProgressReporter(options: ProgressReporterOptions): ProgressReporter {
  let last = -1;
  let reportedAt = -Infinity;
  return {
    update(fraction) {
      const percent = Math.min(DONE - 1, Math.floor(fraction * DONE));
      const now = options.now();
      if (percent <= last || now - reportedAt < MIN_INTERVAL_MS) {
        return;
      }
      last = percent;
      reportedAt = now;
      options.onPercent(percent);
    },
    finish: () => options.onPercent(DONE),
  };
}
