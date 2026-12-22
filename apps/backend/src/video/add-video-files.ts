import type { CoreError } from "@ekrooh/bare/core";
import type { VideoFile } from "@justus/core";
import type { Files } from "../ports/files.ts";
import {
  MAX_POSTER_BYTES,
  addVideo,
  type AddVideoDeps,
  type AddedVideo,
  type VideoClaim,
} from "./add-video.ts";
import type { CancelSwitch } from "./cancel-switch.ts";
import { refuse, toCoreError } from "./video-refusal.ts";

/** A finished video and its poster as files the host or the upload route put in the cache folder. */
export interface VideoRequest extends VideoClaim {
  path: string;
  poster: string;
  folderId?: string;
  /** Names the add, so `cancelAddVideo` can stop it. */
  jobId?: string;
  /** Stops the add and removes what was written. Without it only `cancelAddVideo` can. */
  cancelSwitch?: CancelSwitch;
}

/** A file inside a folder the app may import from. */
export interface ImportFile {
  resolved: string;
  size: number;
}

export interface AddVideoFilesDeps extends Omit<AddVideoDeps, "file" | "poster"> {
  fs: Pick<Files, "closeSync" | "openSync" | "readFileSync" | "readSync" | "unlinkSync">;
  checkImport: (path: string) => [CoreError, null] | [null, ImportFile];
}

/** Adds the video, then deletes both files whatever came of it: Justus made them for this add alone. */
export async function addVideoFiles(
  request: VideoRequest,
  deps: AddVideoFilesDeps,
): Promise<[CoreError, null] | [null, AddedVideo]> {
  const [videoError, video] = deps.checkImport(request.path);
  const [posterError, poster] = deps.checkImport(request.poster);
  try {
    if (videoError) {
      return [videoError, null];
    }
    if (posterError) {
      return [posterError, null];
    }
    if (poster.size > MAX_POSTER_BYTES) {
      return [toCoreError(refuse("bad-poster")), null];
    }
    return await addOpened(request, { ...deps, video, posterFile: poster });
  } finally {
    deleteVideoFiles(request, deps);
  }
}

/** Deletes the two files, each only when it is in a folder the app may import from. */
export function deleteVideoFiles(
  request: Pick<VideoRequest, "path" | "poster">,
  deps: Pick<AddVideoFilesDeps, "checkImport"> & { fs: Pick<Files, "unlinkSync"> },
): void {
  for (const path of [request.path, request.poster]) {
    const [, file] = deps.checkImport(path);
    if (file) {
      deleteQuietly(deps.fs, { path: file.resolved });
    }
  }
}

interface OpenedDeps extends AddVideoFilesDeps {
  video: ImportFile;
  posterFile: ImportFile;
}

async function addOpened(
  request: VideoRequest,
  deps: OpenedDeps,
): Promise<[CoreError, null] | [null, AddedVideo]> {
  const { fs } = deps;
  // One handle for the check and the copy, so both see the same file.
  const handle = fs.openSync(deps.video.resolved, "r");
  try {
    const file = readerOf(fs, { handle, size: deps.video.size });
    const poster = fs.readFileSync(deps.posterFile.resolved) as Uint8Array;
    const result = await addVideo(request, { ...deps, file, poster });
    return result.kind === "added" ? [null, result] : [toCoreError(result), null];
  } finally {
    fs.closeSync(handle);
  }
}

interface OpenFile {
  handle: number;
  size: number;
}

function readerOf(fs: Pick<Files, "readSync">, open: OpenFile): VideoFile {
  return {
    size: open.size,
    read: async (offset, length) => {
      // The read blocks; a pause before each lets a cancel come in between two.
      await new Promise<void>((resolve) => setImmediate(resolve));
      const piece = Buffer.alloc(length);
      const count = fs.readSync(open.handle, piece, 0, length, offset);
      return piece.subarray(0, count);
    },
  };
}

interface DeleteOptions {
  path: string;
}

function deleteQuietly(fs: Pick<Files, "unlinkSync">, options: DeleteOptions): void {
  try {
    fs.unlinkSync(options.path);
  } catch {
    // Already gone.
  }
}
