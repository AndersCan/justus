import type { ByteRange, RangeRead, RangeStream } from "../ports/drive-store";
import type { NotSent } from "./fetch-room";
import { PIECE_BYTES } from "./video-piece";

export interface SendCheck {
  size: number;
  /** The video was let in before and is still being watched. */
  isRunning: boolean;
}

/** Where a video's bytes come from. */
export type VideoSource = {
  readRange(range: ByteRange & { timeoutMs: number }): Promise<RangeRead>;
  /** Why the video should not be sent, if so. Asked before any byte is read, and again when bytes do not come. */
  whyNotSend(check: SendCheck): Promise<NotSent | undefined>;
  /** True when every byte of the video is on this device. */
  isWhole(): Promise<boolean>;
  /** Told once per viewer, when `isWhole` is true. */
  onWhole(): void;
};

/** One answer being sent to the player. */
export type Reader = {
  /** `at`: the next byte the player gets. */
  moveTo(at: number): void;
  close(): void;
};

export type ReaderOptions = ByteRange & {
  /** Called when the video stops being served while this answer is under way. */
  onEnd(): void;
};

/** One video open on the screen, whatever number of requests its player makes. */
export type VideoViewer = {
  size: number;
  ended(): boolean;
  open(options: ReaderOptions): Reader;
  /** Ends every answer and every fetch. */
  end(): void;
};

export type VideoViewerOptions = {
  source: VideoSource;
  size: number;
  /** Nothing is fetched ahead when the bytes are here already. */
  whole: boolean;
  /** No request for this long means that the viewer was closed. */
  closedAfterMs: number;
  onClosed(): void;
};

/** What is fetched at a time. */
const STEP_BYTES = 128 * 1024;
/** Steps under way at once. Few, because what was asked for arrives before the bytes of a jump: 384 kB takes a second at 3 Mbit/s. */
const STEPS_AT_ONCE = 3;
/** How far ahead of the player bytes are fetched. */
const AHEAD_BYTES = 1024 * 1024;
/** How much a player takes past the first piece before it counts as playing. A look at the first or last bytes stays below it. */
const PLAYING_BYTES = PIECE_BYTES;
const STEP_TIMEOUT_MS = 10_000;
/** Wait after a failed fetch, so an unreachable phone is not asked without a pause. */
const RETRY_MS = 2_000;

type Place = { at: number; end: number; onEnd(): void };
type Fetch = { stream?: RangeStream };

/**
 * Decides what is fetched for one open video: about 1 MB ahead of the player, and once it plays the
 * rest. The player's requests are the only sign that it is open: a seek starts a new one at once, a
 * paused player keeps its own, and none for `closedAfterMs` means closed.
 */
export function createVideoViewer(options: VideoViewerOptions): VideoViewer {
  const { source, size } = options;
  const steps = Math.ceil(size / STEP_BYTES);
  const fetched = new Set<number>();
  const fetching = new Map<number, Fetch>();
  /** Oldest first. */
  const places = new Set<Place>();
  let whole = options.whole;
  let playing = false;
  let taken = 0;
  let restFrom = 0;
  let ended = false;
  let closeTimer: ReturnType<typeof setTimeout> | undefined;
  let retryTimer: ReturnType<typeof setTimeout> | undefined;

  /** The missing steps in the order they are needed: first what the open answers send next, then the rest. */
  function* stepsToFetch(): Generator<number> {
    for (const { at, end: last } of places) {
      if (at > last) continue;
      const until = Math.min(last, at + AHEAD_BYTES);
      for (let step = Math.floor(at / STEP_BYTES); step * STEP_BYTES <= until; step++) {
        if (!fetched.has(step)) yield step;
      }
    }
    if (!playing) return;
    const from = Math.floor(restFrom / STEP_BYTES);
    for (let i = 0; i < steps; i++) {
      const step = (from + i) % steps;
      if (!fetched.has(step)) yield step;
    }
  }

  /** Starts what is needed next. A step under way is left to finish after a jump: its bytes are already on their way. */
  function plan(): void {
    const nothingToDo = whole || ended || retryTimer !== undefined;
    if (nothingToDo) return;
    for (const step of stepsToFetch()) {
      if (fetching.size >= STEPS_AT_ONCE) return;
      if (!fetching.has(step)) start(step);
    }
  }

  function start(step: number): void {
    const fetch: Fetch = {};
    fetching.set(step, fetch);
    void fetchStep(step, fetch)
      .catch(() => false)
      .then((arrived) => {
        fetching.delete(step);
        if (ended) return;
        if (arrived) fetched.add(step);
        else waitBeforeRetry();
        if (fetched.size === steps) void checkWhole();
        else plan();
      });
  }

  /** Reads one part and drops the bytes: that leaves them on this device. */
  async function fetchStep(step: number, fetch: Fetch): Promise<boolean> {
    const first = step * STEP_BYTES;
    const last = Math.min(size, first + STEP_BYTES) - 1;
    const read = await source.readRange({ start: first, end: last, timeoutMs: STEP_TIMEOUT_MS });
    if (read.kind !== "open") return false;
    fetch.stream = read.stream;
    if (ended) read.stream.destroy();
    let bytes = 0;
    for await (const chunk of read.stream) bytes += chunk.byteLength;
    return bytes === last - first + 1;
  }

  function waitBeforeRetry(): void {
    clearTimeout(retryTimer);
    retryTimer = setTimeout(() => {
      retryTimer = undefined;
      plan();
    }, RETRY_MS);
  }

  async function checkWhole(): Promise<void> {
    if (whole) return;
    const isWhole = await source.isWhole().catch(() => false);
    // It can end, or another check can finish, during that wait.
    const isSettled = whole || ended;
    if (isSettled || !isWhole) return;
    whole = true;
    source.onWhole();
  }

  function endViewer(): void {
    if (ended) return;
    ended = true;
    clearTimeout(closeTimer);
    clearTimeout(retryTimer);
    for (const fetch of fetching.values()) fetch.stream?.destroy();
    for (const place of places) place.onEnd();
    places.clear();
    options.onClosed();
  }

  function closedSoon(): void {
    clearTimeout(closeTimer);
    closeTimer = setTimeout(endViewer, options.closedAfterMs);
  }

  if (whole) source.onWhole();
  closedSoon();

  return {
    size,
    ended: () => ended,
    open(asked) {
      const { end: last, onEnd } = asked;
      let at = asked.start;
      const place: Place = { at, end: last, onEnd };
      // One piece is read as it is: fetching a whole step for it would be waste.
      const small = last - at < PIECE_BYTES;
      clearTimeout(closeTimer);
      places.add(place);
      if (small) place.at = last + 1;
      else restFrom = at;
      plan();
      return {
        moveTo(next) {
          taken += Math.max(0, next - Math.max(at, PIECE_BYTES));
          at = next;
          if (taken > PLAYING_BYTES) playing = true;
          if (small) return;
          place.at = next;
          // Only the newest answer moves the rest along: a player that reads in two places would make it jump.
          if ([...places].at(-1) === place) restFrom = next;
          plan();
        },
        close() {
          if (!places.delete(place) || ended) return;
          if (places.size === 0) {
            closedSoon();
            // The answers can have brought every byte without a step: a video of one piece has none.
            void checkWhole();
          }
          plan();
        },
      };
    },
    end: endViewer,
  };
}
