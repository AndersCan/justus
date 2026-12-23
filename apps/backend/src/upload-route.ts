import type { LoopbackRouteHandler, LoopbackServer } from "@ekrooh/bare/runtime";
import { isStillPicture, pumpToFile } from "./photo-store";
import type { AddOptions, PhotoStore } from "./photo-store";
import { RENDITION_EXT } from "@justus/core";
import { classifyOrigin } from "./cors";
import type { Files, Paths } from "./ports/files";

const MAX_UPLOAD_BYTES = 50 * 1024 * 1024;

const BASE_RESPONSE_HEADERS = {
  "Content-Type": "application/json",
  "Referrer-Policy": "no-referrer",
};

function errMsg(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

export type UploadRouteDeps = {
  server: LoopbackServer;
  store: PhotoStore;
  /** Temp dir for received uploads (e.g. `<cache>/uploads`). */
  uploadsDir: string;
  fs: Files;
  path: Paths;
};

/**
 * Registers `POST /photos` on the worklet's own loopback server — a real
 * upload route (auth-gated on device) that writes the request body to a temp
 * file and feeds the photo store directly, exactly like the native picker's
 * path would. The browser "Pick photo" posts same-origin in the WebView, and
 * via the Vite proxy in dev; one add path everywhere. Replaces the dev-only
 * Node upload server + inbox indirection.
 */
export function registerUploadRoute(deps: UploadRouteDeps): void {
  deps.fs.mkdirSync(deps.uploadsDir, { recursive: true });
  deps.server.registerRoute("POST", "/photos", handleUpload(deps));
}

function handleUpload(deps: UploadRouteDeps): LoopbackRouteHandler {
  const { fs, path } = deps;
  return (req, res) => {
    void (async () => {
      // Enforce the loopback origin policy (issue #69): only a same-origin
      // (loopback) caller may drive the upload and read its response. A
      // cross-origin browser request is rejected before any body is read, so a
      // remote site cannot upload a photo or read the JSON response back.
      const rawOrigin = req.headers.origin;
      const origin = typeof rawOrigin === "string" ? rawOrigin : undefined;
      const verdict = classifyOrigin(origin);
      if (!verdict.allowed) {
        res.writeHead(403, BASE_RESPONSE_HEADERS);
        res.end(JSON.stringify({ ok: false, error: "cross-origin request forbidden" }));
        return;
      }
      const query = new URL(req.url ?? "/", "http://localhost").searchParams;
      const name = sanitizeName(query.get("filename"));
      // Optional target album; the store falls back to the active one.
      const folderId = query.get("folder") ?? undefined;
      // The Web layer encodes the shared copies itself and posts the thumbnail
      // then the display copy as one body, both JPEG: `thumb` is the
      // thumbnail's byte length. `name`/`sha256`/`takenAt` describe the
      // original, which never leaves the page.
      const thumbBytes = Number(query.get("thumb") ?? "0");
      // Unique subdir per upload so the persisted file's basename is the
      // original file name (the store uses it as the photo's display name)
      // without two concurrent same-name uploads colliding.
      const uploadDir = path.join(
        deps.uploadsDir,
        `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
      );
      fs.mkdirSync(uploadDir, { recursive: true });
      const filePath = path.join(uploadDir, name);
      const send = (
        status: 200 | 400 | 422 | 500,
        body: { ok: boolean; error?: string; id?: string },
      ) => {
        res.writeHead(status, {
          ...BASE_RESPONSE_HEADERS,
          // Reflect only a loopback Origin — never `*` — so a remote site
          // cannot read the response cross-origin.
          ...(verdict.corsOrigin ? { "Access-Control-Allow-Origin": verdict.corsOrigin } : {}),
        });
        res.end(JSON.stringify(body));
      };
      try {
        const bytes = await pumpToFile(req, filePath, MAX_UPLOAD_BYTES, fs);
        if (bytes === 0) {
          send(400, { ok: false, error: "empty upload" });
          return;
        }
        /** A still picture is shared only with its copy; without one this is the raw
         * original. Refused here, and the request's upload dir is removed below. */
        if (thumbBytes === 0 && isStillPicture(name)) {
          send(422, { ok: false, error: "A photo must come with its shareable copy" });
          return;
        }
        let opts: AddOptions | undefined;
        let displayName: string | undefined;
        if (thumbBytes > 0) {
          if (!Number.isInteger(thumbBytes) || thumbBytes >= bytes) {
            send(400, { ok: false, error: "bad thumbnail" });
            return;
          }
          const body = fs.readFileSync(filePath) as unknown as Uint8Array;
          const thumbPath = `${filePath}.thumb${RENDITION_EXT}`;
          fs.writeFileSync(thumbPath, body.subarray(0, thumbBytes));
          fs.writeFileSync(filePath, body.subarray(thumbBytes));
          displayName = query.get("name")?.slice(0, 255) || undefined;
          opts = {
            thumb: thumbPath,
            sha256: query.get("sha256") ?? undefined,
            takenAt: query.get("takenAt") ?? undefined,
          };
        }
        const [err, photo] = await deps.store.add(filePath, displayName, folderId, opts);
        if (err) {
          send(500, { ok: false, error: err.message });
          return;
        }
        // Surface the resulting entry so clients (and e2e) can observe
        // ingest dedupe: a repeated identical upload returns the SAME id.
        send(200, { ok: true, id: photo?.id });
      } catch (e) {
        const message = errMsg(e);
        console.error(`[justus] upload failed: ${message}`);
        // Oversize/rejected uploads: tear down the request stream so a large or
        // malicious upload can't keep the connection open streaming discarded
        // bytes (issue #44). Harmless once the request has already ended.
        try {
          (req as { destroy?: () => void }).destroy?.();
        } catch {
          // already closed
        }
        send(500, { ok: false, error: message });
      } finally {
        // Remove the whole per-request upload dir (not just the file) so a
        // subdir isn't leaked on every upload (issue #44).
        try {
          fs.rmSync(uploadDir, { recursive: true, force: true });
        } catch {
          // temp dir already gone
        }
      }
    })();
  };
}

function sanitizeName(name: string | null): string {
  const base =
    String(name ?? "photo")
      .split(/[/\\]/)
      .pop() ?? "photo";
  const clean = base.replace(/[^a-zA-Z0-9._-]/g, "-");
  return clean || "photo";
}
