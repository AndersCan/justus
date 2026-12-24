import { servedPictureMime } from "./mime";

/** Where a served photo's bytes come from: `open` makes sure they are on disk
 * (spooling them off the member's drive on first use) and returns the file. */
export type MediaSource = {
  mime: string;
  /** `isWanted`: false once the page that asked has gone away. */
  open(asked: { isWanted(): boolean }): Promise<string>;
};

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
    handler: (req: unknown, res: MediaResponse) => void,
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
      server.registerRoute("GET", route, (_req, res) => {
        void (async () => {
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
            });
            let file: string;
            let size: number;
            try {
              file = await current.open({ isWanted: () => isWanted });
              size = fs.statSync(file).size;
            } catch (e) {
              const message = e instanceof Error ? e.message : String(e);
              console.error(`[justus] could not fetch ${loggable(route)}: ${message}`);
              res.writeHead(502, { "Content-Type": "text/plain" });
              res.end("Photo unavailable");
              return;
            }
            // A file piped to a response that has closed stays open for good.
            if (!isWanted) return;
            res.writeHead(200, {
              "Content-Type": servedPictureMime(current.mime),
              "Content-Security-Policy": "default-src 'none'; sandbox",
              "X-Content-Type-Options": "nosniff",
              "Content-Length": String(size),
              // The web view keeps no copy: a deleted photo or a left album must not stay on disk.
              "Cache-Control": "no-store",
            });
            // A client abort destroys the pipe; unhandled, PREMATURE_CLOSE crashes the backend.
            // So does a read error that the pipe hands on to the response, so that is ended first.
            const stream = fs.createReadStream(file) as unknown as {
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
