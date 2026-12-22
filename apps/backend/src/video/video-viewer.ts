import type { ByteRange, RangeRead, RangeStream } from "../ports/drive-store";

/** Where a video's bytes come from. */
export type VideoSource = {
  readRange(range: ByteRange & { timeoutMs: number }): Promise<RangeRead>;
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

/** What is fetched at a time. Small, so a seek or a delete waits little for what is under way. */
export const STEP_BYTES = 256 * 1024;
/** How far ahead of the player bytes are fetched. */
export const AHEAD_BYTES = 1024 * 1024;
/** What an answer reads and sends at a time: the size of a stored block. */
export const PIECE_BYTES = 64 * 1024;
/** How much a player takes past the first piece before it counts as playing. A look at the first or last bytes stays below it. */
const PLAYING_BYTES = PIECE_BYTES;
/** Parts of the rest of the video fetched at once. */
const REST_AT_ONCE = 2;
const STEP_TIMEOUT_MS = 30_000;
/** Wait after a failed fetch, so an unreachable phone is not asked without a pause. */
const RETRY_MS = 2_000;

type Place = { at: number; end: number; onEnd(): void };
type Fetch = { cancelled: boolean; stream?: RangeStream };

/**
 * Decides what is fetched for one open video. The player only asks for bytes, so its requests
 * are the only sign of what the viewer does:
 * - open: a request is being answered, or the last one ended less than `closedAfterMs` ago.
 *   A seek ends one request and starts another at once, and a paused player keeps its request.
 * - playing: the player took more than `PLAYING_BYTES` past the first piece of the file. From
 *   then on the rest is fetched too, from the player's place to the end and then the start.
 * - closed: no request for `closedAfterMs`. Everything under way stops.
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

  /** The missing parts the open answers need next. */
  function stepsAhead(): Set<number> {
    const ahead = new Set<number>();
    for (const { at, end } of places) {
      if (at > end) continue;
      const last = Math.floor(Math.min(end, at + AHEAD_BYTES) / STEP_BYTES);
      for (let step = Math.floor(at / STEP_BYTES); step <= last; step++) {
        if (!fetched.has(step)) ahead.add(step);
      }
    }
    return ahead;
  }

  /** The next missing parts of the rest, besides `ahead`. */
  function stepsOfRest(ahead: ReadonlySet<number>): Set<number> {
    const rest = new Set<number>();
    if (!playing) return rest;
    const from = Math.floor(restFrom / STEP_BYTES);
    for (let i = 0; i < steps && rest.size < REST_AT_ONCE; i++) {
      const step = (from + i) % steps;
      if (!fetched.has(step) && !ahead.has(step)) rest.add(step);
    }
    return rest;
  }

  function cancel(step: number, fetch: Fetch): void {
    fetch.cancelled = true;
    fetching.delete(step);
    fetch.stream?.destroy();
  }

  function plan(): void {
    if (whole || ended) return;
    const ahead = stepsAhead();
    const rest = stepsOfRest(ahead);
    for (const [step, fetch] of fetching) {
      if (!ahead.has(step) && !rest.has(step)) cancel(step, fetch);
    }
    if (retryTimer) return;
    for (const step of ahead) start(step);
    // The rest waits until the player has what it needs next.
    if (ahead.size > 0) return;
    for (const step of rest) start(step);
  }

  function start(step: number): void {
    if (fetching.has(step)) return;
    const fetch: Fetch = { cancelled: false };
    fetching.set(step, fetch);
    void fetchStep(step, fetch)
      .catch(() => false)
      .then((arrived) => {
        if (fetch.cancelled) return;
        fetching.delete(step);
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
    if (fetch.cancelled) {
      read.stream.destroy();
      return false;
    }
    fetch.stream = read.stream;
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
    if (whole || !(await source.isWhole().catch(() => false)) || ended) return;
    whole = true;
    source.onWhole();
  }

  function end(): void {
    if (ended) return;
    ended = true;
    clearTimeout(closeTimer);
    clearTimeout(retryTimer);
    for (const [step, fetch] of fetching) cancel(step, fetch);
    for (const place of places) place.onEnd();
    places.clear();
    options.onClosed();
  }

  function closedSoon(): void {
    clearTimeout(closeTimer);
    closeTimer = setTimeout(end, options.closedAfterMs);
  }

  if (whole) source.onWhole();
  closedSoon();

  return {
    size,
    ended: () => ended,
    open({ start: at, end: last, onEnd }) {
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
          if (places.size === 0) closedSoon();
          plan();
        },
      };
    },
    end,
  };
}
