/** Tells the page how far the file is that comes now, for each album kept in full. */
import type { DownloadProgress } from "@justus/core";

/** The shortest time between two pushes for one album. */
export const PROGRESS_EVERY_MS = 1000;

export interface KeepProgressDeps {
  onProgress(progress: DownloadProgress): void;
  now(): number;
  /** Runs `task` once after `delayMs`; returns the cancel. */
  schedule(task: () => void, delayMs: number): () => void;
}

/** A part of a file was read on its way to this phone. */
export interface PartRead {
  folderId: string;
  photoId: string;
  /** The size of the whole file. */
  bytes: number;
  /** The ids of the files after it, in order. */
  next: readonly string[];
  /** Asks the drive how much of the file is here; can reject. */
  bytesHere(): Promise<number>;
}

export interface KeepProgress {
  read(part: PartRead): void;
  stop(): void;
}

interface LookOptions {
  part: PartRead;
  /** Undefined when the drive could not tell. */
  here: number | undefined;
}

/**
 * Pushes once a part was read and at most every `PROGRESS_EVERY_MS` per album, so nothing runs while no file comes.
 * The number is what the drive has, so a file that goes on starts from there, and it never goes back.
 */
export function createKeepProgress(deps: KeepProgressDeps): KeepProgress {
  type AlbumProgress = {
    folderId: string;
    pending: PartRead | undefined;
    lastLookAt: number | undefined;
    isWaiting: boolean;
    cancelTimer: (() => void) | undefined;
    /** The photo pushed last, and its bytes. */
    pushed: { photoId: string; bytesHere: number } | undefined;
  };
  const albums = new Map<string, AlbumProgress>();
  let stopped = false;

  function albumFor(folderId: string): AlbumProgress {
    const known = albums.get(folderId);
    if (known) return known;
    const created: AlbumProgress = {
      folderId,
      pending: undefined,
      lastLookAt: undefined,
      isWaiting: false,
      cancelTimer: undefined,
      pushed: undefined,
    };
    albums.set(folderId, created);
    return created;
  }

  function arm(album: AlbumProgress): void {
    if (stopped) return;
    const isBusy = album.isWaiting || album.cancelTimer !== undefined;
    if (isBusy || album.pending === undefined) return;
    const now = deps.now();
    if (album.lastLookAt === undefined || now - album.lastLookAt >= PROGRESS_EVERY_MS) {
      look(album);
      return;
    }
    album.cancelTimer = deps.schedule(
      () => look(album),
      album.lastLookAt + PROGRESS_EVERY_MS - now,
    );
  }

  function look(album: AlbumProgress): void {
    album.cancelTimer = undefined;
    const part = album.pending;
    if (stopped || part === undefined) return;
    album.pending = undefined;
    album.lastLookAt = deps.now();
    album.isWaiting = true;
    part.bytesHere().then(
      (here) => finishLook(album, { part, here }),
      () => finishLook(album, { part, here: undefined }),
    );
  }

  function finishLook(album: AlbumProgress, options: LookOptions): void {
    album.isWaiting = false;
    if (stopped) return;
    const { part, here } = options;
    if (here !== undefined && part.bytes > 0) {
      const last = album.pushed?.photoId === part.photoId ? album.pushed.bytesHere : 0;
      const bytesHere = Math.min(part.bytes, Math.max(here, last));
      album.pushed = { photoId: part.photoId, bytesHere };
      deps.onProgress({
        folderId: album.folderId,
        photoId: part.photoId,
        bytesHere,
        bytes: part.bytes,
        next: [...part.next],
      });
    }
    arm(album);
  }

  return {
    read(part) {
      if (stopped) return;
      const album = albumFor(part.folderId);
      album.pending = part;
      arm(album);
    },
    stop() {
      stopped = true;
      for (const album of albums.values()) {
        album.cancelTimer?.();
        album.cancelTimer = undefined;
        album.pending = undefined;
      }
      albums.clear();
    },
  };
}
