import type {
  PickedVideo,
  PickedVideoItem,
  ShrinkVideoArgs,
  ShrinkVideoResult,
  VideoFile,
  VideoProgress,
} from "@justus/core";
import { createAddVideo } from "./create-add-video";
import type { KillMarker, MarkedVideo } from "./kill-marker";
import type { AlbumFile } from "./video-port";
import type { LandedSave, SaveRequest, VideoHost } from "./video-host";
import { type VideoRow, videoRowsOf } from "./video-rows";

/** A minute of 1080p phone footage: High is offered, and it must be encoded. */
export function phoneClip(id: string, changes: Partial<PickedVideo> = {}): PickedVideo {
  return {
    id,
    name: `${id}.mov`,
    bytes: 120_000_000,
    sha256: `sha-${id}`,
    durationMs: 60_000,
    width: 1920,
    height: 1080,
    rotation: 0,
    codec: "hevc",
    fps: 30,
    bitrate: 16_000_000,
    hdr: false,
    audioCodec: "aac",
    audioChannels: 2,
    hasTrimEdit: false,
    canEncode: { short720: true, short1080: true },
    ...changes,
  };
}

export function madeCopy(id: string, bytes = 20_000_000): ShrinkVideoResult {
  return { path: `${id}.mp4`, posterPath: `${id}.jpg`, bytes, encoder: "fake", elapsedMs: 1 };
}

interface Call<Args, Answer> {
  args: Args;
  answer(value: Answer): void;
}

/** Lets settled promises reach the machine and its next step. */
export function settle(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 0));
}

export interface FakeOptions {
  marker?: KillMarker;
  /** What the albums hold when the app starts; `unreadable` when the backend does not answer. */
  albums?: AlbumFile[] | "unreadable";
  sources?: Map<string, VideoFile>;
  /** Hashes the album holds already, as `folder/hash`. */
  held?: string[];
  /** Albums that take no more videos. */
  lost?: ReadonlySet<string>;
  /** Cleanups give up at once. */
  patience?: "none";
}

/** The whole job on a host whose every answer is given by the test. */
export function fakeAddVideo(options: FakeOptions = {}) {
  const shrinks: Call<ShrinkVideoArgs, ShrinkVideoResult>[] = [];
  const saves: Call<SaveRequest, LandedSave>[] = [];
  const events: string[] = [];
  const listeners = new Set<(progress: VideoProgress) => void>();
  let picks: PickedVideoItem[] = [];

  const host: VideoHost = {
    pick: (request) =>
      Promise.resolve({
        items: request.files?.map(({ name }) => phoneClip(name, { name })) ?? picks,
      }),
    rateControl: "loose",
    encoder: {
      shrinkVideo: (args) =>
        new Promise((answer) => {
          events.push(`shrink ${args.id} ${Math.min(args.width, args.height)}`);
          shrinks.push({ args, answer });
        }),
      cancelVideo(args) {
        events.push(`stop ${args.id}`);
        return Promise.resolve();
      },
      releaseVideo(args) {
        events.push(`release ${args.id}`);
        return Promise.resolve();
      },
      onVideoProgress(listener) {
        listeners.add(listener);
        return () => listeners.delete(listener);
      },
    },
    openSource: (id) => options.sources?.get(id),
    readPoster: (path) => Promise.resolve(`data:${path}`),
    save: (args) =>
      new Promise((answer) => {
        events.push(`save ${args.video.id} ${args.quality} to ${args.video.folderId}`);
        saves.push({ args, answer });
      }),
  };
  let marked: MarkedVideo[] = [];
  const marker: KillMarker = options.marker ?? {
    write: (videos) => void (marked = videos),
    reportClosed: () => Promise.resolve(),
  };
  let jobs = 0;
  const logged: string[] = [];
  const addVideo = createAddVideo({
    host,
    marker,
    createId: () => `job-${++jobs}`,
    readAlbums: () =>
      options.albums === "unreadable"
        ? Promise.reject(new Error("no answer"))
        : Promise.resolve(options.albums ?? []),
    cancelAddVideo(jobId) {
      events.push(`cancel ${jobId}`);
      return Promise.resolve();
    },
    isInAlbum: (file) => options.held?.includes(`${file.folderId}/${file.sha256}`) === true,
    takeBackDelete: () => {},
    canAddTo: (folderId) => options.lost?.has(folderId) !== true,
    removeFromAlbum(entry) {
      events.push(`remove ${entry.id} from ${entry.folderId}`);
      return Promise.resolve();
    },
    wait: () => (options.patience === "none" ? Promise.resolve() : new Promise(() => {})),
    log: (line) => void logged.push(line),
  });

  return {
    addVideo,
    /** What reached the host and the album, in order. */
    events,
    /** What was written to the log. */
    logged,
    /** The videos a kill would lose now. */
    marked: () => marked,
    lastShrink: () => lastOf(shrinks),
    lastSave: () => lastOf(saves),
    report: (progress: VideoProgress) => listeners.forEach((listener) => listener(progress)),
    rows: () => videoRowsOf(addVideo.actor.snapshot()),
    /** `name state reason` of each row. */
    lines: () => videoRowsOf(addVideo.actor.snapshot()).map(lineOf),
    /** What the phone's own picker answers from now on. */
    offer(items: PickedVideoItem[]) {
      picks = items;
    },
    async pick(folderId: string, items: PickedVideoItem[]) {
      picks = items;
      const outcome = await addVideo.pick({ folderId, limit: 50 });
      await settle();
      return outcome;
    },
    /** Finishes the running shrink and its save. */
    async finishOne() {
      const shrink = lastOf(shrinks);
      shrink.answer(madeCopy(shrink.args.id));
      await settle();
      lastOf(saves).answer({ id: `entry-${shrink.args.id}` });
      await settle();
    },
  };
}

function lineOf(row: VideoRow): string {
  return [row.id, row.state, row.reason].filter((part) => part !== undefined).join(" ");
}

function lastOf<T>(calls: T[]): T {
  const call = calls.at(-1);
  if (call === undefined) {
    throw new Error("nothing was asked of the host yet");
  }
  return call;
}
