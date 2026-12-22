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

/** A cancel ends the upload and names the add to the backend, which removes a video that had just landed. */
async function upload(options: BrowserHostOptions, request: SaveRequest): Promise<LandedSave> {
  const { file, signal } = request;
  const poster = await options.openFile(file.posterPath);
  const video = await options.openFile(file.path);
  const hangUp = new AbortController();
  const jobId = options.createId();
  function onAbort() {
    void options.cancelAddVideo(jobId);
    hangUp.abort();
  }
  signal.addEventListener("abort", onAbort);
  if (signal.aborted) {
    return { reason: "cancelled" };
  }
  const query = describe(request, { jobId, posterBytes: poster.size });
  const baseUrl = options.baseUrl();
  const response = await options
    .fetch(`${baseUrl}/photos/video?${query}`, {
      method: "POST",
      headers: { "Content-Type": "application/octet-stream" },
      // Both files are on disk, so the browser sends them piece by piece.
      body: new Blob([poster, video]),
      signal: hangUp.signal,
    })
    .finally(() => signal.removeEventListener("abort", onAbort));
  const answer: UploadAnswer = await response.json();
  if (response.ok && answer.id !== undefined) {
    return { id: answer.id };
  }
  return { reason: saveReason(answer.code) };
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
