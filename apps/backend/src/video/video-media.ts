import type { LoopbackRouteHandler, LoopbackServer } from "@ekrooh/bare/runtime";
import { loggable } from "../lazy-media";
import { errCode } from "../p2p-log";
import type { ByteRange } from "../ports/drive-store";
import { askedRange, type AskedRange } from "./byte-range";
import type { NotSent } from "./fetch-room";
import { watchClient } from "./watch-client";
import { readPiece, readSize } from "./video-piece";
import { createVideoViewer, type VideoSource, type VideoViewer } from "./video-viewer";

type Request = Parameters<LoopbackRouteHandler>[0];
type Response = Parameters<LoopbackRouteHandler>[1];

export type VideoWaits = {
  /** Longest wait for the first bytes before the answer is 503. */
  firstPieceMs: number;
  /** Longest wait for a later piece before the connection is cut. */
  nextPieceMs: number;
  /** No request for this long means that the viewer was closed. */
  closedAfterMs: number;
};

const WAITS: VideoWaits = { firstPieceMs: 4_000, nextPieceMs: 10_000, closedAfterMs: 5_000 };

/** The page waits up to 30 s between two tries of a stalled video, and its viewer closes meanwhile. A video that closed this recently is still the one being watched. */
const SAME_WATCH_MS = 60_000;

export type VideoMedia = {
  /** Serve `route` from `source`. A second call changes the source and keeps open answers. */
  serve(route: string, source: VideoSource): void;
  /** Stop serving `route`: open answers are cut, fetching stops, later requests get a 404. */
  drop(route: string): void;
  has(route: string): boolean;
  /** True when `route` is being watched and its video is no longer on the drive. */
  isGone(route: string): Promise<boolean>;
};

type Served = {
  source: VideoSource;
  viewer?: Promise<ViewerFound>;
  /** When its last viewer closed; undefined when that one ended for lack of space. */
  closedAt?: number;
};
type ViewerFound =
  | { kind: "open"; viewer: VideoViewer }
  | { kind: "missing" | "timedOut" | NotSent };

interface RefuseOptions {
  status: keyof typeof REFUSALS;
  headers?: Record<string, string>;
}

const REFUSALS = {
  404: "Not found",
  416: "Range not satisfiable",
  503: "Video unavailable",
  507: "Not enough space",
};

function closedJustNow(entry: Served): boolean {
  return entry.closedAt !== undefined && Date.now() - entry.closedAt < SAME_WATCH_MS;
}

/** The page has a text of its own for 507, so only a phone without space for the video gives it. */
const STATUS_OF = { missing: 404, timedOut: 503, tooLarge: 503, noSpace: 507 } as const;

function refuse(response: Response, options: RefuseOptions): void {
  const { status, headers } = options;
  response.writeHead(status, {
    "Content-Type": "text/plain",
    "Cache-Control": "no-store",
    ...headers,
  });
  response.end(REFUSALS[status]);
}

interface FailureOptions {
  response: Response;
  thrown: unknown;
  /** This phone has no space for the video. */
  isFull: boolean;
}

function sayFailed(route: string, options: FailureOptions): void {
  const { response, thrown, isFull } = options;
  if (response.destroyed) return;
  console.error(`[justus] could not send ${loggable(route)}: ${errCode(thrown)}`);
  if (response.headersSent) response.destroy();
  else refuse(response, { status: isFull ? 507 : 503 });
}

interface VideoHeadOptions extends ByteRange {
  size: number;
  /** True when the player asked for a range. */
  part: boolean;
}

function writeVideoHead(response: Response, options: VideoHeadOptions): void {
  const { size, part, start, end } = options;
  response.writeHead(part ? 206 : 200, {
    "Content-Type": "video/mp4",
    // In lower case, as in lazy-media.ts: else it can be sent twice.
    "content-length": String(end - start + 1),
    "Accept-Ranges": "bytes",
    "Cache-Control": "no-store",
    ...(part ? { "Content-Range": `bytes ${start}-${end}/${size}` } : {}),
  });
}

interface RequestedRangeOptions {
  size: number;
}

/** `If-Range` names a version this route never gave out, so the range does not apply. */
function requestedRange(request: Request, options: RequestedRangeOptions): AskedRange {
  const { range, "if-range": version } = request.headers;
  return askedRange(version === undefined ? range?.toString() : undefined, options);
}

interface Exchange {
  request: Request;
  response: Response;
}

/**
 * Video routes, answered straight from the album drive in the ranges a player asks for: a video
 * is too large to copy to the cache first, as `lazy-media.ts` does. The first piece is read before
 * the status is sent, so a video no connected phone has gives a 503. One its source does not send
 * is refused there too.
 */
export function createVideoMedia(
  server: Pick<LoopbackServer, "registerRoute">,
  waits: VideoWaits = WAITS,
): VideoMedia {
  const served = new Map<string, Served>();
  const registered = new Set<string>();

  async function openViewer(entry: Served): Promise<ViewerFound> {
    const read = await readSize(entry.source, { timeoutMs: waits.firstPieceMs });
    if (read.kind === "missing" || read.kind === "timedOut") return read;
    const whyNot = await entry.source.whyNotSend({
      size: read.size,
      isRunning: closedJustNow(entry),
    });
    if (whyNot !== undefined) return { kind: whyNot };
    const viewer = createVideoViewer({
      // Looked up per call: an album change can open the drive again.
      source: {
        readRange: (range) => entry.source.readRange(range),
        whyNotSend: (check) => entry.source.whyNotSend(check),
        isWhole: () => entry.source.isWhole(),
        onWhole: () => entry.source.onWhole(),
      },
      size: read.size,
      whole: await entry.source.isWhole().catch(() => false),
      closedAfterMs: waits.closedAfterMs,
      onClosed: () => {
        entry.viewer = undefined;
        entry.closedAt = Date.now();
      },
    });
    return { kind: "open", viewer };
  }

  /** The open viewer of this video, or a new one. One that could not open is not kept. */
  async function viewerOf(entry: Served): Promise<ViewerFound> {
    const opening = (entry.viewer ??= openViewer(entry));
    try {
      const found = await opening;
      if (found.kind !== "open" && entry.viewer === opening) entry.viewer = undefined;
      return found;
    } catch (thrown: unknown) {
      if (entry.viewer === opening) entry.viewer = undefined;
      throw thrown;
    }
  }

  /** Bytes did not come. When the space ran out, the viewer ends, so the next request says why. */
  async function endIfFull(entry: Served, viewer: VideoViewer): Promise<boolean> {
    const check = { size: viewer.size, isRunning: true };
    const whyNot = await entry.source.whyNotSend(check).catch(() => undefined);
    if (whyNot !== "noSpace") return false;
    viewer.end();
    entry.closedAt = undefined;
    return true;
  }

  async function answer(route: string, exchange: Exchange): Promise<void> {
    const { request, response } = exchange;
    const entry = served.get(route);
    if (!entry) return refuse(response, { status: 404 });
    const client = watchClient(response);
    const found = await viewerOf(entry);
    if (client.left()) return;
    if (served.get(route) !== entry) return refuse(response, { status: 404 });
    if (found.kind !== "open") {
      return refuse(response, { status: STATUS_OF[found.kind] });
    }
    const { viewer } = found;
    const { size } = viewer;
    const asked = requestedRange(request, { size });
    if (asked.kind === "outside") {
      const headers = { "Accept-Ranges": "bytes", "Content-Range": `bytes */${size}` };
      return refuse(response, { status: 416, headers });
    }
    const part = asked.kind === "part";
    const { start, end } = part ? asked : { start: 0, end: size - 1 };
    const videoHead = { size, part, start, end };
    if (size === 0) {
      writeVideoHead(response, videoHead);
      response.end();
      return;
    }

    const reader = viewer.open({
      start,
      end,
      onEnd: () => {
        if (response.headersSent) response.destroy();
      },
    });
    client.onLeave(() => reader.close());
    try {
      const { firstPieceMs, nextPieceMs } = waits;
      let piece = await readPiece(entry.source, { start, end, size, timeoutMs: firstPieceMs });
      if (client.left()) return;
      if (piece.kind === "missing") viewer.end();
      if (viewer.ended()) return refuse(response, { status: 404 });
      if (piece.kind === "late") {
        const isFull = await endIfFull(entry, viewer);
        if (client.left()) return;
        return refuse(response, { status: isFull ? 507 : 503 });
      }
      writeVideoHead(response, videoHead);
      while (piece.kind === "bytes") {
        await client.send(piece.bytes);
        if (client.left()) return;
        reader.moveTo(piece.next);
        if (piece.next > end) {
          response.end();
          return;
        }
        const next = { start: piece.next, end, size, timeoutMs: nextPieceMs };
        piece = await readPiece(entry.source, next);
        if (client.left()) return;
      }
      // The next request looks the video up again.
      if (piece.kind === "missing") viewer.end();
      else await endIfFull(entry, viewer);
      console.warn(`[justus] ${loggable(route)} stopped: the next bytes did not come`);
      response.destroy();
    } catch (thrown: unknown) {
      sayFailed(route, { response, thrown, isFull: await endIfFull(entry, viewer) });
    } finally {
      reader.close();
    }
  }

  function handle(route: string): LoopbackRouteHandler {
    return (request, response) => {
      answer(route, { request, response }).catch((thrown: unknown) =>
        sayFailed(route, { response, thrown, isFull: false }),
      );
    };
  }

  return {
    serve(route, source) {
      const entry = served.get(route);
      if (entry) entry.source = source;
      else served.set(route, { source });
      if (registered.has(route)) return;
      registered.add(route);
      server.registerRoute("GET", route, handle(route));
    },
    drop(route) {
      const entry = served.get(route);
      if (!entry) return;
      served.delete(route);
      void entry.viewer?.then(
        (found) => found.kind === "open" && found.viewer.end(),
        () => {},
      );
    },
    has: (route) => served.has(route),
    async isGone(route) {
      const entry = served.get(route);
      if (!entry?.viewer) return false;
      const read = await readSize(entry.source, { timeoutMs: waits.firstPieceMs }).catch(
        () => undefined,
      );
      return read?.kind === "missing";
    },
  };
}
