import type { DownloadProgress, DownloadSpeed, KeepAll, Photo } from "@justus/core";
import type { Saved } from "./arrival-line";
import { copy } from "../copy/copy";
import { lackingPhotos } from "./lacking-photos";
import { leftOutVideos } from "./left-out-videos";
import { shownName } from "./people";
import { speedMegabytes } from "./speed-words";
import { isHeldHere, isHolderConnected, videoSize } from "./video-words";

/** What comes now, as the bar and the ring draw it. */
interface Coming {
  /** The photo or video that comes now, for its picture. */
  photo: Photo;
  /** Whole, 0 to 100. */
  percent: number;
  /** As {@link speedMegabytes} gives it; unset while the speed is not known or too slow to say. */
  megabytes?: string;
  /** What comes after it, in order. */
  next: Photo[];
  /** Photos and videos of the album this phone still lacks, the one that comes now included. */
  left: number;
}

/** The card under an album's title while this phone downloads all of it. */
export type DownloadCard =
  | (Coming & { kind: "video"; bytesHere: number; bytes: number })
  /** Photos are many small files, so the bar counts them: `saved` is of the photos only, no videos. */
  | (Coming & { kind: "photos"; saved: Saved })
  /** `bytes`: what the rest takes, as mobile data may cost money. */
  | { kind: "waitingForWifi"; left: number; bytes: number }
  | { kind: "noSpace"; left: number }
  /** Nobody who has any of the rest is connected. `isAlone`: nobody at all is. `askName`: set when one person alone has it. */
  | { kind: "nobodyConnected"; left: number; isAlone: boolean; saved: Saved; askName?: string }
  /** Everything is here, or the rest did not start yet. */
  | { kind: "saved"; saved: Saved; left: number };

export interface DownloadCardOptions {
  albumId: string;
  /** Unset when the album is not downloaded in full. */
  keepAll: KeepAll | undefined;
  progress: DownloadProgress | undefined;
  speed: DownloadSpeed | undefined;
  /** Nobody is reached yet, but it is too early to say that nobody is connected. */
  isConnecting: boolean;
  /** Nobody else in the album is connected. */
  isAlone: boolean;
  /** The names you gave people, by identity. */
  friends: Readonly<Record<string, string>>;
}

/**
 * The card for an album's `photos`; undefined when it is not downloaded in full, or while it is not known what is
 * here. What comes now wins over "noSpace", which stays set until a run that has space again ends. A video that
 * `progress` names comes though the setting leaves it out, so it counts as lacking.
 */
export function downloadCard(
  photos: readonly Photo[],
  options: DownloadCardOptions,
): DownloadCard | undefined {
  const { albumId, keepAll, progress, speed, isConnecting, isAlone, friends } = options;
  if (!keepAll || photos.length === 0) return undefined;
  const lacking = withComingVideo(photos, {
    lacking: lackingPhotos(photos, keepAll),
    albumId,
    keepAll,
    progress,
  });
  const left = lacking.length;
  const saved = savedOf(photos, { lacking });
  if (left === 0) {
    // Then only a big video that was put first can be held up: the setting leaves it out, so it is not in `lacking`.
    const heldUp = leftOutVideos(photos, { keepAll }) === undefined ? undefined : keepAll.paused;
    if (heldUp === "noSpace") return { kind: "noSpace", left };
    if (heldUp === "mobileData") return { kind: "waitingForWifi", left, bytes: 0 };
    return { kind: "saved", saved, left };
  }
  if (keepAll.paused === "mobileData") {
    return {
      kind: "waitingForWifi",
      left,
      bytes: lacking.reduce((sum, { size }) => sum + size, 0),
    };
  }

  const current =
    progress === undefined || progress.folderId !== albumId
      ? undefined
      : photos.find((photo) => photo.id === progress.photoId);
  if (current !== undefined && progress !== undefined) {
    const megabytes = megabytesOf(speed, { albumId });
    const coming: Pick<Coming, "photo" | "left" | "next" | "megabytes"> = {
      photo: current,
      left,
      next: nextOf(photos, { ids: progress.next }),
    };
    if (megabytes) coming.megabytes = megabytes;
    if (current.video !== undefined) {
      return {
        kind: "video",
        ...coming,
        percent: percentOf(progress.bytesHere, progress.bytes),
        bytesHere: progress.bytesHere,
        bytes: progress.bytes,
      };
    }
    const withoutVideo = savedOf(
      photos.filter((photo) => photo.video === undefined),
      { lacking: lacking.filter((photo) => photo.video === undefined) },
    );
    return {
      kind: "photos",
      ...coming,
      percent: percentOf(withoutVideo.here, withoutVideo.total),
      saved: withoutVideo,
    };
  }

  if (lacking.some((photo) => photo.holders?.kind !== "inAlbum")) return undefined;
  if (keepAll.paused === "noSpace") return { kind: "noSpace", left };

  const isSomebodyThere = lacking.some(isHolderConnected);
  if (!isSomebodyThere && !isConnecting && lacking.some(isWithSomebody)) {
    const askName = onlyHolderName(lacking, friends);
    return {
      kind: "nobodyConnected",
      left,
      isAlone,
      saved,
      ...(askName === undefined ? {} : { askName }),
    };
  }
  return { kind: "saved", saved, left };
}

interface ComingVideoOptions {
  lacking: Photo[];
  albumId: string;
  keepAll: KeepAll;
  progress: DownloadProgress | undefined;
}

/** The lacking photos, and the video that `progress` names when this phone lacks it, which the setting left out. */
function withComingVideo(photos: readonly Photo[], options: ComingVideoOptions): Photo[] {
  const { lacking, albumId, keepAll, progress } = options;
  if (progress === undefined || progress.folderId !== albumId) return lacking;
  if (keepAll.paused === "mobileData") return lacking;
  const coming = photos.find((photo) => photo.id === progress.photoId);
  if (coming === undefined) return lacking;
  const isAlreadyCounted = isHeldHere(coming) || lacking.includes(coming);
  if (isAlreadyCounted) return lacking;
  return [...lacking, coming];
}

/** Somebody has it, connected or not, also one who was not seen for long. */
function isWithSomebody({ holders }: Photo): boolean {
  return holders?.kind === "inAlbum" && holders.others.length + holders.quiet.length > 0;
}

/** The one person who has the rest, on one phone or more; undefined when there are several. */
function onlyHolderName(
  lacking: readonly Photo[],
  friends: DownloadCardOptions["friends"],
): string | undefined {
  const holders = lacking.flatMap((photo) =>
    photo.holders?.kind === "inAlbum" ? [...photo.holders.others, ...photo.holders.quiet] : [],
  );
  const names = new Set(holders.map((holder) => shownName(holder, friends)));
  return names.size === 1 ? [...names][0] : undefined;
}

interface SavedOptions {
  lacking: readonly Photo[];
}

/** What is here of the photos given, and of the lacking ones too. */
function savedOf(photos: readonly Photo[], options: SavedOptions): Saved {
  const here = photos.filter((photo) => isHeldHere(photo)).length;
  return { here, total: here + options.lacking.length };
}

interface NextOptions {
  ids: readonly string[];
}

/** The photos named, in order, without those here already or unknown to the album. */
function nextOf(photos: readonly Photo[], options: NextOptions): Photo[] {
  return options.ids.flatMap((id) => {
    const photo = photos.find((candidate) => candidate.id === id);
    return photo === undefined || isHeldHere(photo) ? [] : [photo];
  });
}

interface MegabytesOptions {
  albumId: string;
}

/** The speed of this album while it is not done, in megabytes a second. */
function megabytesOf(
  speed: DownloadSpeed | undefined,
  options: MegabytesOptions,
): string | undefined {
  if (speed === undefined || speed.isDone) return undefined;
  if (speed.folderId !== options.albumId) return undefined;
  return speedMegabytes(speed.bytesPerSecond);
}

/** Whole percent, rounded down: 100 only when all is here. */
export function percentOf(here: number, total: number): number {
  if (total <= 0) return 0;
  return Math.min(100, Math.floor((here * 100) / total));
}

/** "118 of 190 MB": both in the unit {@link videoSize} gives the whole. */
export function sizeSoFar(bytesHere: number, bytes: number): string {
  const here = Math.min(bytesHere, bytes);
  const megabyte = 1_000_000;
  const inWhole = here === bytes ? Math.round : Math.floor;
  let text: string;
  if (bytes < 9_950_000) {
    text = (here / megabyte).toFixed(1);
  } else if (bytes < 999_500_000) {
    text = String(inWhole(here / megabyte));
  } else {
    const tenths = inWhole(here / 100_000_000);
    const whole = Math.floor(tenths / 10);
    const decimal = tenths % 10;
    text = `${whole}.${decimal}`;
  }
  return copy("download.of_size", { here: text, size: videoSize(bytes) });
}
