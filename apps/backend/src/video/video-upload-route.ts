import type { CoreError } from "@ekrooh/bare/core";
import type { LoopbackRouteHandler, LoopbackServer } from "@ekrooh/bare/runtime";
import { VIDEO_LIMITS } from "@justus/core";
import { classifyOrigin } from "../cors";
import type { PhotoStore } from "../photo-store.ts";
import type { Files, Paths } from "../ports/files.ts";
import { PhotoError } from "../photo-error.ts";
import type { VideoClaim } from "./add-video.ts";
import { createCancelSwitch, type CancelSwitch } from "./cancel-switch.ts";
import { refuse, toCoreError } from "./video-refusal.ts";

export const VIDEO_UPLOAD_ROUTE = "/photos/video";

const STATUS_BY_CODE = new Map<string, 403 | 404 | 409 | 413 | 422 | 500 | 507>([
  [PhotoError.VIDEO_OFF, 403],
  [PhotoError.NOT_A_MEMBER, 403],
  [PhotoError.HANDOVER_REFUSED, 403],
  [PhotoError.NO_ACTIVE_FOLDER, 404],
  [PhotoError.VIDEO_DUPLICATE, 409],
  [PhotoError.ALBUM_NOT_CHANGED, 409],
  [PhotoError.REQUEST_CANCELLED, 409],
  [PhotoError.VIDEO_TOO_BIG, 413],
  [PhotoError.VIDEO_BAD_REQUEST, 422],
  [PhotoError.VIDEO_BAD_POSTER, 422],
  [PhotoError.VIDEO_LARGER_THAN_SOURCE, 422],
  [PhotoError.UNSUPPORTED_FORMAT, 422],
  [PhotoError.VIDEO_DAMAGED, 422],
  [PhotoError.VIDEO_NO_SPACE, 507],
]);

export interface VideoUploadDeps {
  server: Pick<LoopbackServer, "registerRoute">;
  store: Pick<PhotoStore, "addVideo" | "findVideoRefusal" | "remove" | "runVideoJob">;
  /** Temporary folder for received uploads. */
  uploadsDir: string;
  fs: Pick<
    Files,
    "closeSync" | "existsSync" | "mkdirSync" | "openSync" | "readdirSync" | "rmSync" | "writeSync"
  >;
  path: Pick<Paths, "join">;
  newId: () => string;
  /** An upload that sends nothing for this long is ended; a minute when left out. */
  quietMs?: number;
  /** The most bytes a video may have; the app's limit when left out. */
  videoBytes?: number;
}

type Request = Parameters<LoopbackRouteHandler>[0];
type Response = Parameters<LoopbackRouteHandler>[1];
type Answer = [CoreError, null] | [null, { id: string; folderId?: string }];

const QUIET_MS = 60_000;
/** Looks before the time is up, so one late look after the phone slept does not end an upload. */
const QUIET_LOOKS = 4;

/** How long a caller that never said how much it sends has to read a refusal, before it is cut off. */
const LAST_WORD_MS = 1_000;

/** Names the folder of one upload inside `uploadsDir`. */
const FOLDER_PREFIX = "video-";

/**
 * `POST /photos/video`: the body is the poster (JPEG, `poster` bytes long) and then the MP4. The
 * query describes the add: `folder`, `quality`, and of the picked file `name`, `sha256`, `size`,
 * `takenAt`, `codec`; `encoder` says what shrank it; `job` names the add for `photos.cancelAddVideo`. A caller that hangs up before the answer cancels the add.
 */
export function registerVideoUploadRoute(deps: VideoUploadDeps): void {
  deleteReceived(deps);
  deps.server.registerRoute("POST", VIDEO_UPLOAD_ROUTE, (req, res) => {
    void answerUpload(deps, { req, res });
  });
}

/** Deletes what a killed app was still receiving: up to a whole video for each upload. */
function deleteReceived(deps: VideoUploadDeps): void {
  const { fs, path, uploadsDir } = deps;
  const names = fs.existsSync(uploadsDir) ? fs.readdirSync(uploadsDir).map(String) : [];
  for (const name of names) {
    if (name.startsWith(FOLDER_PREFIX)) {
      fs.rmSync(path.join(uploadsDir, name), { recursive: true, force: true });
    }
  }
}

interface Exchange {
  req: Request;
  res: Response;
}

async function answerUpload(deps: VideoUploadDeps, exchange: Exchange): Promise<void> {
  const { req, res } = exchange;
  const rawOrigin = req.headers.origin;
  const verdict = classifyOrigin(typeof rawOrigin === "string" ? rawOrigin : undefined);
  const headers = {
    "Content-Type": "application/json",
    "Referrer-Policy": "no-referrer",
    ...(verdict.corsOrigin ? { "Access-Control-Allow-Origin": verdict.corsOrigin } : {}),
  };
  if (!verdict.allowed) {
    res.writeHead(403, headers);
    res.end(JSON.stringify({ ok: false, error: "cross-origin request forbidden" }));
    return;
  }
  const cancelSwitch = createCancelSwitch();
  let hasHungUp = false;
  let isAnswered = false;
  const hangUp = () => {
    hasHungUp = !isAnswered;
    if (hasHungUp) {
      cancelSwitch.cancel();
    }
  };
  // A broken connection can show as a close or as an error, on either stream.
  res.on("close", hangUp);
  res.on("error", hangUp);
  req.on("error", hangUp);
  const jobId = readQuery(req).get("job") ?? undefined;
  const [refused, added] = await deps.store.runVideoJob({ jobId, cancelSwitch }, () =>
    receiveAndAdd(deps, { req, cancelSwitch }),
  );
  if (hasHungUp) {
    // Too late to stop, and nobody hears that it was added: the person cancelled, so it goes.
    if (added) {
      await deps.store.remove(added.id, added.folderId);
    }
    return;
  }
  isAnswered = true;
  if (refused) {
    res.writeHead(STATUS_BY_CODE.get(refused.code) ?? 500, headers);
    res.end(JSON.stringify({ ok: false, code: refused.code, error: refused.message }));
    // The rest of the body is read and dropped, or the browser reports a network error instead of the answer.
    req.resume();
    if (req.headers["content-length"] === undefined) {
      const lastWord = setTimeout(() => req.destroy(), LAST_WORD_MS);
      // Once it is all here, the connection may already serve another request.
      req.once("close", () => clearTimeout(lastWord));
    }
    return;
  }
  res.writeHead(200, headers);
  res.end(JSON.stringify({ ok: true, id: added.id }));
}

interface Upload {
  req: Request;
  cancelSwitch: CancelSwitch;
}

function readQuery(req: Request): URLSearchParams {
  return new URL(req.url ?? "/", "http://localhost").searchParams;
}

async function receiveAndAdd(deps: VideoUploadDeps, upload: Upload): Promise<Answer> {
  const query = readQuery(upload.req);
  const claim = readClaim(query);
  const folderId = query.get("folder") ?? undefined;
  const posterBytes = Number(query.get("poster"));
  const isPosterSize =
    Number.isInteger(posterBytes) && posterBytes >= 1 && posterBytes <= VIDEO_LIMITS.posterBytes;
  if (!isPosterSize) {
    return [toCoreError(refuse("bad-poster")), null];
  }
  const bodyBytes = Number(upload.req.headers["content-length"] ?? 0);
  const videoBytes = deps.videoBytes ?? VIDEO_LIMITS.bytes;
  if (bodyBytes > posterBytes + videoBytes) {
    return [toCoreError(refuse("too-big")), null];
  }
  // The body is on the disk twice for a moment: as received, and in the album.
  const refused = await deps.store.findVideoRefusal(claim, {
    folderId,
    neededBytes: bodyBytes * 2,
  });
  if (refused) {
    return [refused, null];
  }
  const folder = deps.path.join(deps.uploadsDir, `${FOLDER_PREFIX}${deps.newId()}`);
  const poster = deps.path.join(folder, "poster.jpg");
  const path = deps.path.join(folder, "video.mp4");
  deps.fs.mkdirSync(folder, { recursive: true });
  try {
    const { cancelSwitch } = upload;
    const quietMs = deps.quietMs ?? QUIET_MS;
    const body = { fs: deps.fs, poster, path, posterBytes, videoBytes, cancelSwitch, quietMs };
    const received = await receiveBody(upload.req, body);
    if (received === "quiet") {
      return [toCoreError(refuse("failed", { detail: "the upload stopped" })), null];
    }
    if (received !== "received") {
      return [toCoreError(refuse(received)), null];
    }
    return await deps.store.addVideo({ ...claim, path, poster, folderId, cancelSwitch });
  } finally {
    deps.fs.rmSync(folder, { recursive: true, force: true });
  }
}

interface BodyFiles {
  fs: Pick<Files, "closeSync" | "openSync" | "writeSync">;
  poster: string;
  path: string;
  posterBytes: number;
  videoBytes: number;
  cancelSwitch: CancelSwitch;
  quietMs: number;
}

type Received = "received" | "too-big" | "cancelled" | "quiet";

/** Resolves once `heard` was not called for `quietMs`. */
function watchQuiet(quietMs: number) {
  let looks = 0;
  let announce = () => {};
  const whenQuiet = new Promise<void>((resolve) => {
    announce = resolve;
  });
  const timer = setInterval(() => {
    looks += 1;
    if (looks > QUIET_LOOKS) {
      announce();
    }
  }, quietMs / QUIET_LOOKS);
  return {
    whenQuiet,
    heard() {
      looks = 0;
    },
    stop: () => clearInterval(timer),
  };
}

/** Writes the body to its two files as it arrives. Rejects when the caller hangs up. */
async function receiveBody(req: Request, files: BodyFiles): Promise<Received> {
  const { fs, posterBytes, videoBytes, cancelSwitch } = files;
  const poster = fs.openSync(files.poster, "w");
  const video = fs.openSync(files.path, "w");
  const quiet = watchQuiet(files.quietMs);
  let isTooBig = false;
  let announceTooBig = () => {};
  const tooBig = new Promise<Received>((resolve) => {
    announceTooBig = () => resolve("too-big");
  });
  async function writeBody(): Promise<Received> {
    let received = 0;
    // An early `break` would close the connection before the answer is sent.
    for await (const chunk of req as AsyncIterable<Uint8Array>) {
      quiet.heard();
      const posterPart = chunk.subarray(0, Math.max(0, posterBytes - received));
      const videoPart = chunk.subarray(posterPart.byteLength);
      received += chunk.byteLength;
      if (received - posterBytes > videoBytes) {
        // The answer does not wait for the rest, which may never end.
        isTooBig = true;
        announceTooBig();
      }
      // The files are closed by then.
      if (isTooBig || cancelSwitch.isCancelled()) {
        continue;
      }
      writeAll(fs, { handle: poster, bytes: posterPart });
      writeAll(fs, { handle: video, bytes: videoPart });
    }
    return "received";
  }
  // A cancel by name does not wait for the caller, who may have stopped sending.
  const cancelled = cancelSwitch.whenCancelled.then(() => "cancelled" as const);
  const stopped = quiet.whenQuiet.then(() => {
    // What still comes in is dropped.
    cancelSwitch.cancel();
    return "quiet" as const;
  });
  try {
    return await Promise.race([tooBig, writeBody(), cancelled, stopped]);
  } finally {
    quiet.stop();
    fs.closeSync(poster);
    fs.closeSync(video);
  }
}

interface Piece {
  handle: number;
  bytes: Uint8Array;
}

function writeAll(fs: Pick<Files, "writeSync">, piece: Piece): void {
  let rest = piece.bytes;
  while (rest.byteLength > 0) {
    rest = rest.subarray(fs.writeSync(piece.handle, rest));
  }
}

function readClaim(query: URLSearchParams): VideoClaim {
  return {
    quality: query.get("quality") ?? "",
    source: {
      name: query.get("name") ?? "",
      sha256: query.get("sha256") ?? "",
      size: Number(query.get("size")),
      takenAt: query.get("takenAt") ?? undefined,
      codec: query.get("codec") ?? undefined,
      encoder: query.get("encoder") ?? undefined,
    },
  };
}
