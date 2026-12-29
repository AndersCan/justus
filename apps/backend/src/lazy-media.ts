import { FOR_GRID } from "@justus/core";
import { servedPictureMime } from "./mime";
import type { RangeStream } from "./ports/drive-store";

/** A photo that is streamed from its drive, with no copy in a file. */
export type StreamedMedia = {
  size: number;
  /** When the bytes are of another type than the source says, as for a photo converted for this page. */
  mime?: string;
  /** Opened once for each load, and destroyed when the page that asked goes away. */
  stream(): Promise<RangeStream>;
};

/** Where a served photo's bytes come from: `open` makes sure they are on disk
 * (fetching them off the member's drive on first use) and returns the file, or a
 * stream from the drive. */
export type MediaSource = {
  mime: string;
  open(asked: AskedMedia): Promise<string | StreamedMedia>;
};

export interface AskedMedia {
  /** False once the page that asked has gone away. */
  isWanted(): boolean;
  /** The page draws it small, among many others. */
  isForGrid: boolean;
}

/** The part of a response the route writes. */
export type MediaResponse = {
  headersSent: boolean;
  writeHead(status: number, headers: Record<string, string>): unknown;
  end(text?: string): unknown;
  destroy(): unknown;
  on(event: "close", listener: () => void): unknown;
};

/** The part of the loopback server the route registers on. */
export type RouteServer = {
  registerRoute(
    method: string,
    route: string,
    handler: (req: { url?: string }, res: MediaResponse) => void,
  ): void;
};

type FileSystem = {
  statSync(path: string): { size: number };
  createReadStream(path: string): unknown;
};

/** The route as it may appear in logs. The last segment is the spool name, which encodes the album key, so it stays out of the uploaded logs. */
export function loggable(route: string): string {
  return `${route.slice(0, route.lastIndexOf("/") + 1)}…`;
}

export type LazyMedia = {
  /** Serve `route` from `source`. Nothing is fetched until the route is loaded. */
  serve(route: string, source: MediaSource): void;
  /** Stop serving `route`: later loads get a 404. */
  drop(route: string): void;
  has(route: string): boolean;
};

/**
 * Photo routes whose bytes are pulled only when the Web layer loads them.
 *
 * Listing an album used to spool every member's photo to disk and mount the
 * file, so opening an album downloaded all of it. A route here instead spools
 * on its first GET: the grid fetches thumbnails as they scroll into view, and
 * a display copy only when the photo is opened. Hyperdrive replicates sparsely,
 * so display copies nobody opens are never downloaded. Previews are fetched
 * in the background while phones are connected (`photos/thumbs.ts`).
 *
 * The loopback server can't unregister a route, so each one looks its source
 * up per request; `drop` makes it answer 404.
 */
export function createLazyMedia(server: RouteServer, fs: FileSystem): LazyMedia {
  const sources = new Map<string, MediaSource>();
  const registered = new Set<string>();

  return {
    serve(route, source) {
      sources.set(route, source);
      if (registered.has(route)) return;
      registered.add(route);
      server.registerRoute("GET", route, (req, res) => {
        void (async () => {
          let fromDrive: RangeStream | undefined;
          try {
            console.info(`[justus] media request ${loggable(route)}`);
            const current = sources.get(route);
            if (!current) {
              res.writeHead(404, { "Content-Type": "text/plain" });
              res.end("Not found");
              return;
            }
            let isWanted = true;
            res.on("close", () => {
              isWanted = false;
              fromDrive?.destroy();
            });
            let opened: string | StreamedMedia;
            let size: number;
            try {
              opened = await current.open({
                isWanted: () => isWanted,
                isForGrid: req.url?.endsWith(FOR_GRID) ?? false,
              });
              if (typeof opened === "string") {
                size = fs.statSync(opened).size;
              } else {
                size = opened.size;
                fromDrive = isWanted ? await opened.stream() : undefined;
              }
            } catch (e) {
              const message = e instanceof Error ? e.message : String(e);
              console.error(`[justus] could not fetch ${loggable(route)}: ${message}`);
              res.writeHead(502, { "Content-Type": "text/plain" });
              res.end("Photo unavailable");
              return;
            }
            const { mime = current.mime } = typeof opened === "string" ? {} : opened;
            // A file piped to a response that has closed stays open for good.
            if (!isWanted) {
              fromDrive?.destroy();
              return;
            }
            res.writeHead(200, {
              "Content-Type": servedPictureMime(mime),
              "Content-Security-Policy": "default-src 'none'; sandbox",
              "X-Content-Type-Options": "nosniff",
              // In lower case: bare-http1 sets it by that name for a file it sends in one go, and would send it twice.
              "content-length": String(size),
              // The web view keeps no copy: a deleted photo or a left album must not stay on disk.
              "Cache-Control": "no-store",
            });
            // A client abort destroys the pipe; unhandled, PREMATURE_CLOSE crashes the backend.
            // So does a read error that the pipe hands on to the response, so that is ended first.
            const bytes = typeof opened === "string" ? fs.createReadStream(opened) : fromDrive;
            const stream = bytes as unknown as {
              on(event: "error", cb: (e: Error) => void): void;
              pipe(dest: unknown): void;
            };
            stream.on("error", (e) => {
              // The client went away (the grid cancels loads as it scrolls): expected.
              if ((e as { code?: string }).code === "PREMATURE_CLOSE") return;
              console.error(`[justus] read of ${loggable(route)} failed: ${e.message}`);
              res.destroy();
            });
            stream.pipe(res);
          } catch (e) {
            const message = e instanceof Error ? e.message : String(e);
            console.error(`[justus] media response for ${loggable(route)} failed: ${message}`);
            fromDrive?.destroy();
            if (res.headersSent) {
              res.destroy();
              return;
            }
            res.writeHead(500, { "Content-Type": "text/plain" });
            res.end("Photo could not be served");
          }
        })();
      });
    },
    drop(route) {
      sources.delete(route);
    },
    has(route) {
      return sources.has(route);
    },
  };
}
