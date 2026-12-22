import { EncoderError } from "../encoder-error";

/** Copies or encodes one piece at a time and yields how far it is, in seconds. */
export type TrackSteps = AsyncGenerator<number, void, void>;

interface Runner {
  steps: TrackSteps;
  seconds: number;
}

export interface RunOptions {
  signal: AbortSignal;
  onSeconds(seconds: number): void;
}

/**
 * Always advances the track that is behind. The file interleaves picture and sound, so a track
 * that runs ahead would pile up in memory.
 */
export async function runTogether(tracks: TrackSteps[], options: RunOptions): Promise<void> {
  let runners: Runner[] = tracks.map((steps) => ({ steps, seconds: -Infinity }));
  try {
    while (runners.length > 0) {
      if (options.signal.aborted) {
        throw new EncoderError("cancelled");
      }
      const slowest = runners.reduce((a, b) => (b.seconds < a.seconds ? b : a));
      const step = await slowest.steps.next();
      if (step.done) {
        runners = runners.filter((runner) => runner !== slowest);
        continue;
      }
      slowest.seconds = step.value;
      options.onSeconds(Math.min(...runners.map((runner) => runner.seconds)));
    }
  } finally {
    await Promise.allSettled(runners.map((runner) => runner.steps.return()));
  }
}
