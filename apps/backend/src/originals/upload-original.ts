import type { LoopbackRouteHandler, LoopbackServer } from "@ekrooh/bare/runtime";
import { MAX_ORIGINAL_BYTES } from "@justus/core";
import { SPARE_BYTES } from "../albums/move-space.ts";
import { classifyOrigin } from "../cors.ts";
import { errText, type P2pLog } from "../p2p-log.ts";
import type { Files, Paths } from "../ports/files.ts";
import { refuseThrown } from "../video/video-refusal.ts";

export const ORIGINAL_UPLOAD_ROUTE = "/photos/original";

/** A larger grid picture is shown by no other phone. */
const MAX_THUMB_BYTES = 512 * 1024;
const QUIET_MS = 60_000;
/** Looks before the time is up, so one late look after the phone slept does not end an upload. */
const QUIET_LOOKS = 4;
/** How long a caller that never said how much it sends has to read a refusal, before it is cut off. */
const LAST_WORD_MS = 1_000;
/** Marks the files of this route in the folder that picks of the phone's own picker share. */
const FILE_PREFIX = "upload-";

const STATUS_OF = { badRequest: 422, tooLarge: 413, noSpace: 507, writeFailed: 500 } as const;

type RefusedWhy = keyof typeof STATUS_OF;

/** What the caller gets back. `path` and `thumb` go into `AddOriginalArgs`. */
export type OriginalUploadAnswer =
  | { ok: true; path: string; thumb?: string }
  | { ok: false; why: RefusedWhy };

export interface OriginalUploadDeps {
  server: Pick<LoopbackServer, "registerRoute">;
  /** Where originals are staged, the folder `addOriginal` takes them from. */
  stagingFolder: string;
  fs: Pick<
    Files,
    "closeSync" | "existsSync" | "mkdirSync" | "openSync" | "readdirSync" | "rmSync" | "writeSync"
  >;
  path: Pick<Paths, "join">;
  freeBytes(): number;
  newId(): string;
  log: P2pLog;
  /** An upload that sends nothing for this long is ended; a minute when left out. */
  quietMs?: number;
  /** The most bytes a photo may have; the app's limit when left out. */
  maxBytes?: number;
}

type Request = Parameters<LoopbackRouteHandler>[0];
type Response = Parameters<LoopbackRouteHandler>[1];

interface Exchange {
  req: Request;
  res: Response;
}

/**
 * `POST /photos/original`: the body is the grid picture (JPEG, `thumb` bytes long; none when the query leaves
 * `thumb` out) and then the photo as it was picked. Both are written to the staging folder as they arrive.
 */
export function registerOriginalUploadRoute(deps: OriginalUploadDeps): void {
  deleteLeftOver(deps);
  deps.server.registerRoute("POST", ORIGINAL_UPLOAD_ROUTE, (req, res) => {
    answerUpload(deps, { req, res }).catch((thrown: unknown) => {
      deps.log("error", { where: "original.upload", err: errText(thrown) });
      res.destroy();
    });
  });
}

/** Deletes what an ended app was still receiving, or had received and never added. */
function deleteLeftOver(deps: OriginalUploadDeps): void {
  const { fs, path, stagingFolder } = deps;
  const names = fs.existsSync(stagingFolder) ? fs.readdirSync(stagingFolder).map(String) : [];
  for (const name of names) {
    if (name.startsWith(FILE_PREFIX)) {
      fs.rmSync(path.join(stagingFolder, name), { force: true });
    }
  }
}

async function answerUpload(deps: OriginalUploadDeps, exchange: Exchange): Promise<void> {
  const { req, res } = exchange;
  const rawOrigin = req.headers.origin;
  const verdict = classifyOrigin(typeof rawOrigin === "string" ? rawOrigin : undefined);
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    "Referrer-Policy": "no-referrer",
  };
  if (verdict.corsOrigin) {
    headers["Access-Control-Allow-Origin"] = verdict.corsOrigin;
  }
  if (!verdict.allowed) {
    res.writeHead(403, headers);
    res.end(JSON.stringify({ ok: false, error: "cross-origin request forbidden" }));
    return;
  }
  let isGone = false;
  let announceGone = () => {};
  const whenGone = new Promise<void>((resolve) => {
    announceGone = resolve;
  });
  function leave() {
    isGone = true;
    announceGone();
  }
  // A broken connection can show as a close or as an error, on either stream.
  res.on("close", leave);
  res.on("error", leave);
  req.on("error", leave);
  const answer = await stage(deps, { req, whenGone, isGone: () => isGone });
  if (isGone) return;
  res.writeHead(answer.ok ? 200 : STATUS_OF[answer.why], headers);
  res.end(JSON.stringify(answer));
  if (!answer.ok) {
    drain(req);
  }
}

/** Reads and drops the rest of the body, or the browser reports a network error instead of the answer. */
function drain(req: Request): void {
  req.resume();
  if (req.headers["content-length"] !== undefined) return;
  const lastWord = setTimeout(() => req.destroy(), LAST_WORD_MS);
  // Once it is all here, the connection may already serve another request.
  req.once("close", () => clearTimeout(lastWord));
}

interface Upload {
  req: Request;
  /** Resolves when the caller hung up. */
  whenGone: Promise<void>;
  isGone(): boolean;
}

/** Anything but `ok` leaves no file behind, and so does a caller that hung up. */
async function stage(deps: OriginalUploadDeps, upload: Upload): Promise<OriginalUploadAnswer> {
  const { fs, stagingFolder, maxBytes = MAX_ORIGINAL_BYTES } = deps;
  const { req } = upload;
  const query = new URL(req.url ?? "/", "http://localhost").searchParams;
  const thumbBytes = Number(query.get("thumb") ?? 0);
  const isThumbSize =
    Number.isInteger(thumbBytes) && thumbBytes >= 0 && thumbBytes <= MAX_THUMB_BYTES;
  if (!isThumbSize) return { ok: false, why: "badRequest" };
  const bodyBytes = Number(req.headers["content-length"] ?? 0);
  if (bodyBytes > thumbBytes + maxBytes) return { ok: false, why: "tooLarge" };
  // The photo is on the disk twice for a moment: as received, and in the album.
  if (deps.freeBytes() < bodyBytes * 2 + SPARE_BYTES) return { ok: false, why: "noSpace" };

  const id = deps.newId();
  const name = `${FILE_PREFIX}${id}`;
  const path = deps.path.join(stagingFolder, `${name}.bin`);
  const thumb = deps.path.join(stagingFolder, `${name}-thumb.jpg`);
  let answer: OriginalUploadAnswer;
  try {
    fs.mkdirSync(stagingFolder, { recursive: true });
    const why = await receive(upload, { ...deps, maxBytes, path, thumb, thumbBytes });
    answer =
      why === undefined
        ? { ok: true, path, ...(thumbBytes > 0 ? { thumb } : {}) }
        : { ok: false, why };
  } catch (thrown: unknown) {
    deps.log("error", { where: "original.upload", err: errText(thrown) });
    const isFull = refuseThrown(thrown).code === "no-space";
    answer = { ok: false, why: isFull ? "noSpace" : "writeFailed" };
  }
  if (!answer.ok || upload.isGone()) {
    fs.rmSync(path, { force: true });
    fs.rmSync(thumb, { force: true });
  }
  return answer;
}

interface ReceiveOptions extends Pick<OriginalUploadDeps, "fs" | "quietMs"> {
  path: string;
  thumb: string;
  thumbBytes: number;
  maxBytes: number;
}

/** Writes the body to its files as it arrives. Gives why not, or undefined when all of it is there. */
async function receive(upload: Upload, options: ReceiveOptions): Promise<RefusedWhy | undefined> {
  const { thumbBytes, maxBytes } = options;
  const files = openFiles(options);
  const quiet = watchQuiet(options.quietMs ?? QUIET_MS);
  let isOver = false;
  let announceTooLarge = () => {};
  const tooLarge = new Promise<"tooLarge">((resolve) => {
    announceTooLarge = () => resolve("tooLarge");
  });
  let announceFailed = (_thrown: unknown) => {};
  const failed = new Promise<never>((_, reject) => {
    announceFailed = reject;
  });

  async function readBody(): Promise<RefusedWhy | undefined> {
    let received = 0;
    // An early end of this loop would close the connection before the answer is sent.
    for await (const chunk of upload.req as AsyncIterable<Uint8Array>) {
      quiet.heard();
      const thumbPart = chunk.subarray(0, Math.max(0, thumbBytes - received));
      received += chunk.byteLength;
      if (received > thumbBytes + maxBytes) {
        announceTooLarge();
        isOver = true;
      }
      if (isOver) continue;
      try {
        files.write(thumbPart, chunk.subarray(thumbPart.byteLength));
      } catch (thrown: unknown) {
        announceFailed(thrown);
        isOver = true;
      }
    }
    return received > thumbBytes ? undefined : "badRequest";
  }

  const stopped = Promise.race([upload.whenGone, quiet.whenQuiet]).then(
    () => "writeFailed" as const,
  );
  try {
    return await Promise.race([tooLarge, failed, readBody(), stopped]);
  } finally {
    // What still comes in is dropped: the files are closed.
    isOver = true;
    quiet.stop();
    files.close();
  }
}

interface UploadFiles {
  write(thumbPart: Uint8Array, photoPart: Uint8Array): void;
  close(): void;
}

function openFiles(options: ReceiveOptions): UploadFiles {
  const { fs, path, thumb, thumbBytes } = options;
  const photoHandle = fs.openSync(path, "w");
  let thumbHandle: number | undefined;
  try {
    thumbHandle = thumbBytes > 0 ? fs.openSync(thumb, "w") : undefined;
  } catch (thrown: unknown) {
    fs.closeSync(photoHandle);
    throw thrown;
  }
  function writeAll(handle: number, bytes: Uint8Array): void {
    let rest = bytes;
    while (rest.byteLength > 0) {
      rest = rest.subarray(fs.writeSync(handle, rest));
    }
  }
  return {
    write(thumbPart, photoPart) {
      if (thumbHandle !== undefined) {
        writeAll(thumbHandle, thumbPart);
      }
      writeAll(photoHandle, photoPart);
    },
    close() {
      fs.closeSync(photoHandle);
      if (thumbHandle !== undefined) {
        fs.closeSync(thumbHandle);
      }
    },
  };
}

/** `whenQuiet` resolves once `heard` was not called for `quietMs`. */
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
