import type { VideoEncoder, VideoFile } from "@justus/core";
import type { VideoEncoderOptions } from "../video-encoder/create-video-encoder";
import { saveReason } from "./failure-reasons";
import type { LandedSave, SaveRequest, VideoHost } from "./video-host";

export interface BrowserHostOptions {
  createEncoder(options: Pick<VideoEncoderOptions, "chooseFiles">): VideoEncoder;
  /** Opens a file the encoder wrote, without reading it into memory. */
  openFile(path: string): Promise<File>;
  fetch: typeof fetch;
  /** Where the backend answers; empty for the page's own origin. */
  baseUrl(): string;
  /** Stops the add with this name, or removes its video when that landed just before. */
  cancelAddVideo(jobId: string): Promise<unknown>;
  createId(): string;
}

/** Shrinks in a worker of this page and sends the result to the backend over HTTP. */
export function createBrowserHost(options: BrowserHostOptions): VideoHost {
  const filesById = new Map<string, File>();
  let handed: File[] = [];
  const { pickVideos, releaseVideo, ...encoder } = options.createEncoder({
    chooseFiles: () => Promise.resolve(handed),
  });
  return {
    async pick(request) {
      const { limit, files = [] } = request;
      const chosen = files.slice(0, limit);
      // The encoder asks for the files before anything else can run.
      handed = chosen;
      const result = await pickVideos({ limit });
      // One item per file, in the same order.
      for (const [index, { id }] of result.items.entries()) {
        const file = chosen[index];
        if (file) {
          filesById.set(id, file);
        }
      }
      return result;
    },
    encoder: {
      ...encoder,
      releaseVideo(args) {
        filesById.delete(args.id);
        return releaseVideo(args);
      },
    },
    openSource(id) {
      const file = filesById.get(id);
      return file && toVideoFile(file);
    },
    readPoster: (path) =>
      options
        .openFile(path)
        .then(toImageAddress)
        .catch(() => undefined),
    save: (request) =>
      upload(options, request).catch(
        (): LandedSave => ({ reason: request.signal.aborted ? "cancelled" : "writeFailed" }),
      ),
  };
}

function toVideoFile(file: File): VideoFile {
  return {
    size: file.size,
    async read(offset, length) {
      const part = file.slice(offset, offset + length);
      return new Uint8Array(await part.arrayBuffer());
    },
  };
}

/** The app's policy allows `data:` images but no `blob:` ones. A poster is as small as a photo's thumbnail. */
function toImageAddress(file: Blob): Promise<string | undefined> {
  return new Promise((resolve) => {
    const reader = new FileReader();
    reader.addEventListener("loadend", () => {
      resolve(typeof reader.result === "string" ? reader.result : undefined);
    });
    reader.readAsDataURL(file);
  });
}

interface UploadAnswer {
  id?: string;
  code?: string;
}

/**
 * Without an answer the video may be in the album all the same, so before this ends the backend is
 * told to stop the add, or to remove what had just landed.
 */
async function upload(options: BrowserHostOptions, request: SaveRequest): Promise<LandedSave> {
  const { file, signal } = request;
  const poster = await options.openFile(file.posterPath);
  const video = await options.openFile(file.path);
  if (signal.aborted) {
    return { reason: "cancelled" };
  }
  const jobId = options.createId();
  const query = describe(request, { jobId, posterBytes: poster.size });
  // Both files are on disk, so the browser sends them piece by piece.
  const body = new Blob([poster, video]);
  const answer = await send(options, { query, body, signal }).catch(() => "none" as const);
  if (answer === "none") {
    await options.cancelAddVideo(jobId);
    return { reason: signal.aborted ? "cancelled" : "writeFailed" };
  }
  return answer.id === undefined ? { reason: saveReason(answer.code) } : { id: answer.id };
}

interface SendRequest {
  query: URLSearchParams;
  body: Blob;
  signal: AbortSignal;
}

/** A cancel hangs up until the backend has answered; from then on the answer is read to its end. */
async function send(options: BrowserHostOptions, request: SendRequest): Promise<UploadAnswer> {
  const { query, body, signal } = request;
  const hangUp = new AbortController();
  function onAbort() {
    hangUp.abort();
  }
  signal.addEventListener("abort", onAbort);
  const baseUrl = options.baseUrl();
  const response = await options
    .fetch(`${baseUrl}/photos/video?${query}`, {
      method: "POST",
      headers: { "Content-Type": "application/octet-stream" },
      body,
      signal: hangUp.signal,
    })
    .finally(() => signal.removeEventListener("abort", onAbort));
  return response.json();
}

interface BodyOptions {
  jobId: string;
  posterBytes: number;
}

function describe(request: SaveRequest, options: BodyOptions): URLSearchParams {
  const { video, picked, file, quality } = request;
  return new URLSearchParams({
    folder: video.folderId,
    job: options.jobId,
    poster: String(options.posterBytes),
    quality,
    name: picked.name,
    sha256: picked.sha256,
    size: String(picked.bytes),
    codec: picked.codec,
    ...(picked.takenAt === undefined ? {} : { takenAt: picked.takenAt }),
    ...(file.encoder === undefined ? {} : { encoder: file.encoder }),
  });
}
