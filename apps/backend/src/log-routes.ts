import type { LoopbackServer, LoopbackRouteHandler } from "@ekrooh/bare/runtime";
import { classifyOrigin } from "./cors";
import type { LogCollector, LogFilter, LogLevel, LogQuery } from "./log-collector";

const BASE_HEADERS = {
  "Content-Type": "application/json",
  "Referrer-Policy": "no-referrer",
} as const;

/**
 * Registers the debug-log HTTP surface (`/__logs`) on the worklet's loopback
 * server (issue #13):
 *   GET  /__logs?format=jsonl|text&tail=N&level=  -> captured entries
 *   GET  /__logs?files=all&level=&sources=a,b      -> every line of the kept files, as text
 *   POST /__logs                                   -> ingest a batch (loopback origin)
 *   GET  /__state                                  -> p2p state snapshot (same gate)
 *   GET  /__keyring                                -> files of each keyring drive this phone is Admin of (same gate)
 *
 * Both verbs are gated by the same loopback-origin policy as the rest of the
 * surface (issue #69): a cross-origin page in the WebView must not be able to
 * read the device's debug logs (folder names, peer keys, sync activity) or
 * inject entries. "Loopback is local" is NOT sufficient — the WebView can load
 * other origins, so an unauthenticated same-loopback GET would be exfiltratable
 * exactly like the pre-#69 `POST /photos` was.
 */
export function registerLogRoutes(deps: {
  server: LoopbackServer;
  collector: LogCollector;
  /** Live p2p state snapshot, served at `GET /__state` (#200). */
  debugState?: () => unknown;
  /** Keyring drive files this phone holds as Admin, served at `GET /__keyring` (encrypted albums). */
  keyringFiles?: () => Promise<unknown>;
}): void {
  deps.server.registerRoute("GET", "/__logs", makeGetHandler(deps.collector));
  deps.server.registerRoute("POST", "/__logs", makePostHandler(deps.collector));
  const debugState = deps.debugState;
  if (debugState) deps.server.registerRoute("GET", "/__state", makeStateHandler(debugState));
  if (deps.keyringFiles) {
    deps.server.registerRoute("GET", "/__keyring", makeKeyringHandler(deps.keyringFiles));
  }
}

/** `GET /__keyring`: the same loopback-origin gate, since the listing names the people an album holds keys for. */
function makeKeyringHandler(readFiles: () => Promise<unknown>): LoopbackRouteHandler {
  return (...[request, response]: Parameters<LoopbackRouteHandler>) => {
    const origin = request.headers?.origin;
    const verdict = classifyOrigin(typeof origin === "string" ? origin : undefined);
    if (!verdict.allowed) {
      response.writeHead(403, BASE_HEADERS);
      response.end(JSON.stringify({ ok: false, error: "cross-origin request forbidden" }));
      return;
    }
    readFiles().then(
      (snapshot) => {
        response.writeHead(200, {
          ...BASE_HEADERS,
          ...(verdict.corsOrigin ? { "Access-Control-Allow-Origin": verdict.corsOrigin } : {}),
        });
        response.end(JSON.stringify(snapshot, undefined, 2));
      },
      (error: unknown) => {
        response.writeHead(500, BASE_HEADERS);
        response.end(
          JSON.stringify({
            ok: false,
            error: error instanceof Error ? error.message : String(error),
          }),
        );
      },
    );
  };
}

/** `GET /__state`: same loopback-origin gate as `/__logs`, since the snapshot
 * carries peer keys and folder ids. */
function makeStateHandler(debugState: () => unknown): LoopbackRouteHandler {
  return (req, res) => {
    const origin = req.headers?.origin;
    const verdict = classifyOrigin(typeof origin === "string" ? origin : undefined);
    if (!verdict.allowed) {
      res.writeHead(403, BASE_HEADERS);
      res.end(JSON.stringify({ ok: false, error: "cross-origin request forbidden" }));
      return;
    }
    try {
      const body = JSON.stringify(debugState(), null, 2);
      res.writeHead(200, {
        ...BASE_HEADERS,
        ...(verdict.corsOrigin ? { "Access-Control-Allow-Origin": verdict.corsOrigin } : {}),
      });
      res.end(body);
    } catch (e) {
      res.writeHead(500, BASE_HEADERS);
      res.end(JSON.stringify({ ok: false, error: e instanceof Error ? e.message : String(e) }));
    }
  };
}

function parseQuery(url: string | undefined): LogQuery {
  const q = new URL(url ?? "/", "http://localhost").searchParams;
  const format = q.get("format") === "text" ? "text" : "jsonl";
  const tailRaw = q.get("tail");
  const tail = tailRaw !== null ? Number(tailRaw) : undefined;
  const levelRaw = q.get("level");
  const level = LOG_LEVELS_INCLUDES(levelRaw) ? (levelRaw as LogLevel) : undefined;
  return {
    format,
    tail: Number.isFinite(tail) ? tail : undefined,
    level,
  };
}

/** What the page's filters ask for, or undefined when the request is not for the kept files. */
function parseFilesQuery(url: string | undefined): LogFilter | undefined {
  const q = new URL(url ?? "/", "http://localhost").searchParams;
  if (q.get("files") !== "all") return undefined;
  const sources = (q.get("sources") ?? "").split(",").filter(Boolean);
  return { level: parseQuery(url).level, sources };
}

function LOG_LEVELS_INCLUDES(v: string | null): v is LogLevel {
  return v === "debug" || v === "info" || v === "warn" || v === "error";
}

/** Raised when the request body exceeds the accepted byte budget. Distinct
 * from a generic 500 so the handler can respond 413 and stop consuming bytes. */
class BodyTooLargeError extends Error {
  constructor() {
    super("request body too large");
    this.name = "BodyTooLargeError";
  }
}

/**
 * Accumulates the request body into a UTF-8 string without pulling in the
 * bare runtime (mirrors `@ekrooh/bare/runtime`'s `collectRequestBody`, which
 * imports bare-fs/-path/-http1 at the top and cannot load under Node/vitest).
 *
 * Unlike the bare equivalent, this enforces `maxBytes` *while* streaming: it
 * stops reading the moment the byte budget is exceeded and destroys the
 * request, so a hostile client cannot exhaust memory by streaming an enormous
 * body before the collector's own size check runs (issue #155, memory-exhaustion
 * DoS). The bound is the collector's `maxBatchBytes`, so the route and the
 * ingest guard agree.
 */
function readBody(
  req: {
    on: (event: string, cb: (...args: unknown[]) => void) => void;
    destroy?: () => void;
  },
  maxBytes: number,
): Promise<string> {
  return new Promise((resolve, reject) => {
    // Buffer, not TextDecoder/TextEncoder: Bare has neither global (#200).
    const chunks: Uint8Array[] = [];
    let bytes = 0;
    let settled = false;
    const fail = (err: Error) => {
      if (settled) return;
      settled = true;
      try {
        req.destroy?.();
      } catch {
        // ignore — stream teardown is best-effort
      }
      reject(err);
    };
    req.on("data", (chunk) => {
      if (settled) return;
      const buf = typeof chunk === "string" ? Buffer.from(chunk) : (chunk as Uint8Array);
      bytes += buf.length;
      if (bytes > maxBytes) {
        fail(new BodyTooLargeError());
        return;
      }
      chunks.push(buf);
    });
    req.on("end", () => {
      if (settled) return;
      settled = true;
      resolve(Buffer.concat(chunks).toString("utf8"));
    });
    req.on("error", (e: unknown) => fail(e instanceof Error ? e : new Error(String(e))));
  });
}

async function sendFiles(
  texts: AsyncGenerator<string>,
  response: Parameters<LoopbackRouteHandler>[1],
): Promise<void> {
  let isGone = false;
  response.on("close", () => (isGone = true));
  for await (const text of texts) {
    if (isGone) return;
    response.write(text);
  }
  if (!isGone) response.end();
}

function makeGetHandler(collector: LogCollector): LoopbackRouteHandler {
  return (req, res) => {
    const origin = req.headers?.origin;
    const originStr = typeof origin === "string" ? origin : undefined;
    const verdict = classifyOrigin(originStr);
    if (!verdict.allowed) {
      res.writeHead(403, BASE_HEADERS);
      res.end(JSON.stringify({ ok: false, error: "cross-origin request forbidden" }));
      return;
    }
    const filter = parseFilesQuery(req.url);
    if (filter) {
      res.writeHead(200, {
        ...BASE_HEADERS,
        "Content-Type": "text/plain; charset=utf-8",
        ...(verdict.corsOrigin ? { "Access-Control-Allow-Origin": verdict.corsOrigin } : {}),
      });
      // An error nothing catches would end the app: the page is told by a broken download instead.
      sendFiles(collector.textOfFiles(filter), res).catch(() => res.destroy());
      return;
    }
    const { contentType, body } = collector.query(parseQuery(req.url));
    res.writeHead(200, {
      ...BASE_HEADERS,
      "Content-Type": contentType,
      ...(verdict.corsOrigin ? { "Access-Control-Allow-Origin": verdict.corsOrigin } : {}),
    });
    res.end(body);
  };
}

function makePostHandler(collector: LogCollector): LoopbackRouteHandler {
  return (req, res) => {
    void (async () => {
      const origin = req.headers?.origin;
      const originStr = typeof origin === "string" ? origin : undefined;
      const verdict = classifyOrigin(originStr);
      if (!verdict.allowed) {
        res.writeHead(403, BASE_HEADERS);
        res.end(JSON.stringify({ ok: false, error: "cross-origin request forbidden" }));
        return;
      }
      try {
        const raw = await readBody(req as never, collector.maxBatchBytes);
        if (!raw) {
          res.writeHead(400, BASE_HEADERS);
          res.end(JSON.stringify({ ok: false, error: "empty body" }));
          return;
        }
        let parsed: unknown;
        try {
          parsed = JSON.parse(raw);
        } catch {
          res.writeHead(400, BASE_HEADERS);
          res.end(JSON.stringify({ ok: false, error: "invalid json" }));
          return;
        }
        const result = collector.ingestBatch(parsed);
        const status = result.error && result.accepted === 0 ? 400 : 200;
        res.writeHead(status, BASE_HEADERS);
        res.end(JSON.stringify({ ok: !result.error || result.accepted > 0, ...result }));
      } catch (e) {
        if (e instanceof BodyTooLargeError) {
          res.writeHead(413, BASE_HEADERS);
          res.end(JSON.stringify({ ok: false, error: "request body too large" }));
          return;
        }
        const message = e instanceof Error ? e.message : String(e);
        res.writeHead(500, BASE_HEADERS);
        res.end(JSON.stringify({ ok: false, error: message }));
      }
    })();
  };
}
