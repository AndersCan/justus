import type { LoopbackRouteHandler, LoopbackServer } from "@ekrooh/bare/runtime";
import { loggable } from "../lazy-media";
import { askedRange, type AskedRange } from "./byte-range";
import { createVideoViewer, PIECE_BYTES, type VideoSource, type VideoViewer } from "./video-viewer";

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

export type VideoMedia = {
  /** Serve `route` from `source`. A second call changes the source and keeps open answers. */
  serve(route: string, source: VideoSource): void;
  /** Stop serving `route`: open answers are cut, fetching stops, later requests get a 404. */
  drop(route: string): void;
  has(route: string): boolean;
  /** True when `route` is being watched and its video is no longer on the drive. */
  isGone(route: string): Promise<boolean>;
};

type Served = { source: VideoSource; viewer?: Promise<ViewerFound> };
type ViewerFound = { kind: "open"; viewer: VideoViewer } | { kind: "missing" | "timedOut" };
type Piece = { kind: "bytes"; chunks: Uint8Array[]; next: number } | { kind: "missing" | "late" };

/** No file is this long, so reading here answers with the size and fetches no bytes. */
const PAST_ANY_END = Number.MAX_SAFE_INTEGER;

function readSize(source: VideoSource, timeoutMs: number) {
  return source.readRange({ start: PAST_ANY_END, end: PAST_ANY_END, timeoutMs });
}

interface ReadPieceOptions {
  source: VideoSource;
  start: number;
  /** Last byte the answer needs. */
  end: number;
  timeoutMs: number;
}

/** Reads up to the end of the stored block that `start` is in. The read is over when this resolves, so an answer the player does not take holds no read open. */
async function readPiece(options: ReadPieceOptions): Promise<Piece> {
  const { source, start, timeoutMs } = options;
  const blockEnd = (Math.floor(start / PIECE_BYTES) + 1) * PIECE_BYTES - 1;
  const end = Math.min(options.end, blockEnd);
  const read = await source.readRange({ start, end, timeoutMs });
  if (read.kind === "missing" || read.kind === "outside") return { kind: "missing" };
  if (read.kind === "timedOut") return { kind: "late" };
  const chunks: Uint8Array[] = [];
  let next = start;
  try {
    for await (const chunk of read.stream) {
      chunks.push(chunk);
      next += chunk.byteLength;
    }
  } catch (thrown: unknown) {
    if ((thrown as { code?: unknown } | null)?.code === "REQUEST_TIMEOUT") return { kind: "late" };
    throw thrown;
  }
  return next === end + 1 ? { kind: "bytes", chunks, next } : { kind: "late" };
}

function refuse(res: Response, status: 404 | 416 | 503, headers: Record<string, string> = {}) {
  const text = { 404: "Not found", 416: "Range not satisfiable", 503: "Video unavailable" }[status];
  res.writeHead(status, { "Content-Type": "text/plain", "Cache-Control": "no-store", ...headers });
  res.end(text);
}

/** `If-Range` names a version this route never gave out, so the range does not apply. */
function rangeOf(req: Request, size: number): AskedRange {
  const headers = req.headers as Record<string, string | undefined>;
  return askedRange(headers["if-range"] === undefined ? headers.range : undefined, size);
}

function writeHead(
  res: Response,
  asked: AskedRange,
  part: { size: number; start: number; end: number },
) {
  const { size, start, end } = part;
  res.writeHead(asked.kind === "part" ? 206 : 200, {
    "Content-Type": "video/mp4",
    "Content-Length": String(end - start + 1),
    "Accept-Ranges": "bytes",
    "Cache-Control": "no-store",
    ...(asked.kind === "part" ? { "Content-Range": `bytes ${start}-${end}/${size}` } : {}),
  });
}

/**
 * Video routes, answered straight from the album drive in the ranges a player asks for.
 *
 * A photo is copied to the cache before its first byte is sent (`lazy-media.ts`); a video is
 * too large for that. The first piece is read before the status is sent, so a video no
 * connected phone has gives a 503 instead of a player that hangs. What is fetched besides the
 * bytes asked for is decided in `video-viewer.ts`.
 */
export function createVideoMedia(
  server: Pick<LoopbackServer, "registerRoute">,
  waits: VideoWaits = WAITS,
): VideoMedia {
  const served = new Map<string, Served>();
  const registered = new Set<string>();

  async function openViewer(entry: Served): Promise<ViewerFound> {
    const read = await readSize(entry.source, waits.firstPieceMs);
    if (read.kind === "missing" || read.kind === "timedOut") return read;
    const viewer = createVideoViewer({
      // Looked up per call: an album change can open the drive again.
      source: {
        readRange: (range) => entry.source.readRange(range),
        isWhole: () => entry.source.isWhole(),
        onWhole: () => entry.source.onWhole(),
      },
      size: read.size,
      whole: await entry.source.isWhole(),
      closedAfterMs: waits.closedAfterMs,
      onClosed: () => {
        entry.viewer = undefined;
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

  async function answer(route: string, req: Request, res: Response): Promise<void> {
    const entry = served.get(route);
    if (!entry) return refuse(res, 404);
    const client = watchClient(res);
    const found = await viewerOf(entry);
    if (client.left()) return;
    if (served.get(route) !== entry) return refuse(res, 404);
    if (found.kind !== "open") return refuse(res, found.kind === "missing" ? 404 : 503);
    const { viewer } = found;
    const { size } = viewer;
    const asked = rangeOf(req, size);
    if (asked.kind === "outside") return refuse(res, 416, { "Content-Range": `bytes */${size}` });
    const { start, end } = asked.kind === "part" ? asked : { start: 0, end: size - 1 };
    if (size === 0) {
      writeHead(res, asked, { size, start, end });
      res.end();
      return;
    }

    const reader = viewer.open({ start, end, onEnd: () => res.headersSent && res.destroy() });
    client.onLeave(() => reader.close());
    try {
      let piece = await readPiece({
        source: entry.source,
        start,
        end,
        timeoutMs: waits.firstPieceMs,
      });
      if (client.left()) return;
      if (viewer.ended() || piece.kind === "missing") return refuse(res, 404);
      if (piece.kind === "late") return refuse(res, 503);
      writeHead(res, asked, { size, start, end });
      while (piece.kind === "bytes") {
        for (const chunk of piece.chunks) await client.send(chunk);
        if (client.left()) return;
        reader.moveTo(piece.next);
        if (piece.next > end) {
          res.end();
          return;
        }
        piece = await readPiece({
          source: entry.source,
          start: piece.next,
          end,
          timeoutMs: waits.nextPieceMs,
        });
        if (client.left()) return;
      }
      console.warn(
        `[justus] ${loggable(route)} stopped: the next bytes did not come (${piece.kind})`,
      );
      res.destroy();
    } finally {
      reader.close();
    }
  }

  function handle(route: string): LoopbackRouteHandler {
    return (req, res) => {
      answer(route, req, res).catch((thrown: unknown) => {
        if (res.destroyed) return;
        const message = thrown instanceof Error ? thrown.message : String(thrown);
        console.error(`[justus] could not send ${loggable(route)}: ${message}`);
        if (res.headersSent) res.destroy();
        else refuse(res, 503);
      });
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
      const read = await readSize(entry.source, waits.firstPieceMs).catch(() => undefined);
      return read?.kind === "missing";
    },
  };
}

type Client = {
  left(): boolean;
  onLeave(listener: () => void): void;
  /** Resolves when the client can take more, or when it left. */
  send(chunk: Uint8Array): Promise<void>;
};

function watchClient(res: Response): Client {
  let left = false;
  const listeners: (() => void)[] = [];
  let resume = () => {};
  res.on("close", () => {
    left = true;
    resume();
    for (const listener of listeners) listener();
  });
  res.on("drain", () => resume());
  // The client went away mid-answer: expected. Unhandled, it would end the backend.
  res.on("error", () => {});
  return {
    left: () => left,
    onLeave: (listener) => void listeners.push(listener),
    send(chunk) {
      if (left) return Promise.resolve();
      return new Promise((resolve) => {
        resume = resolve;
        if (res.write(chunk)) resolve();
      });
    },
  };
}
