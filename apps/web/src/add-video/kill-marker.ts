import type { VideoRef } from "../machines/video/add-video-machine";

const KEY_PREFIX = "justus:adding-video:";

/** A video this page still has to add, with what tells later whether it landed all the same. */
export interface MarkedVideo extends VideoRef {
  /** Of the picked file. */
  sha256?: string;
  /** The name of its save, once that has begun. */
  jobId?: string;
}

/** Remembers which videos were still to be added, so a later start can say that the app closed meanwhile. */
export interface KillMarker {
  /** Replaces what is remembered for this page. Resolves once it outlives a kill, or cannot be kept. */
  write(videos: MarkedVideo[]): Promise<void>;
  /** Hands over what each closed page left, and forgets it once `report` has ended well. Never rejects. */
  reportClosed(report: (videos: MarkedVideo[]) => Promise<void>): Promise<void>;
}

export type MarkerStorage = Pick<Storage, "getItem" | "setItem" | "removeItem" | "key" | "length">;

export interface KillMarkerOptions {
  /** Storage that refuses only loses the message. */
  getStorage(): MarkerStorage;
  /** Held by each page for as long as it lives, so other tabs leave its videos alone. */
  locks: Pick<LockManager, "request">;
  createId(): string;
}

/** For pages that keep their storage when the app closes: a browser, and the desktop app. */
export function createKillMarker(options: KillMarkerOptions): KillMarker {
  const { getStorage, locks } = options;
  const pageId = options.createId();
  const ownKey = `${KEY_PREFIX}${pageId}`;
  let written = "";
  locks.request(ownKey, () => new Promise<never>(() => {})).catch(() => {});

  async function reportPage(key: string, report: (videos: MarkedVideo[]) => Promise<void>) {
    const videos = parseMarkedVideos(getStorage().getItem(key));
    if (videos.length > 0) {
      await report(videos);
    }
    getStorage().removeItem(key);
  }

  return {
    async write(videos) {
      const text = videos.length === 0 ? "" : JSON.stringify(videos);
      if (text === written) {
        return;
      }
      written = text;
      try {
        if (text === "") {
          getStorage().removeItem(ownKey);
        } else {
          getStorage().setItem(ownKey, text);
        }
      } catch {
        // Full or blocked storage: the videos are still added.
      }
    },
    async reportClosed(report) {
      for (const key of otherPages(options, ownKey)) {
        // A failed report leaves the videos for the next start.
        await locks
          .request(key, { ifAvailable: true }, (lock) => lock && reportPage(key, report))
          .catch(() => {});
      }
    },
  };
}

function otherPages(options: KillMarkerOptions, ownKey: string): string[] {
  try {
    const storage = options.getStorage();
    return Array.from({ length: storage.length }, (_, index) => storage.key(index)).filter(
      (key): key is string => key?.startsWith(KEY_PREFIX) === true && key !== ownKey,
    );
  } catch {
    return [];
  }
}

/** Drops what is not a marked video. */
export function parseMarkedVideos(text: string | null | undefined): MarkedVideo[] {
  try {
    const value: unknown = JSON.parse(text ?? "[]");
    return Array.isArray(value) ? value.flatMap(parseMarkedVideo) : [];
  } catch {
    return [];
  }
}

function parseMarkedVideo(value: unknown): MarkedVideo[] {
  if (!(value instanceof Object)) {
    return [];
  }
  const { id, name, folderId, sha256, jobId } = Object.fromEntries(Object.entries(value));
  const isNamed =
    typeof id === "string" && typeof name === "string" && typeof folderId === "string";
  if (!isNamed) {
    return [];
  }
  return [
    {
      id,
      name,
      folderId,
      ...(typeof sha256 === "string" ? { sha256 } : {}),
      ...(typeof jobId === "string" ? { jobId } : {}),
    },
  ];
}
