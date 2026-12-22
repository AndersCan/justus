import type { VideoRef } from "../machines/video/add-video-machine";

const STORAGE_KEY = "justus:adding-video";

/** Remembers which video was being added, so the next start can say that the app closed meanwhile. */
export interface KillMarker {
  read(): VideoRef | undefined;
  write(video: VideoRef): void;
  clear(): void;
}

export type MarkerStorage = Pick<Storage, "getItem" | "setItem" | "removeItem">;

/** Kept in the page's own getStorage(). Storage that refuses only loses the message. */
export function createKillMarker(getStorage: () => MarkerStorage): KillMarker {
  return {
    read() {
      try {
        return parseVideoRef(JSON.parse(getStorage().getItem(STORAGE_KEY) ?? "null"));
      } catch {
        return undefined;
      }
    },
    write(video) {
      const { id, name, folderId } = video;
      try {
        getStorage().setItem(STORAGE_KEY, JSON.stringify({ id, name, folderId }));
      } catch {
        // Full or blocked storage: the video is still added.
      }
    },
    clear() {
      try {
        getStorage().removeItem(STORAGE_KEY);
      } catch {
        // Blocked storage holds no marker either.
      }
    },
  };
}

function parseVideoRef(value: unknown): VideoRef | undefined {
  if (!(value instanceof Object)) {
    return undefined;
  }
  const { id, name, folderId } = Object.fromEntries(Object.entries(value));
  if (typeof id !== "string" || typeof name !== "string" || typeof folderId !== "string") {
    return undefined;
  }
  return { id, name, folderId };
}
