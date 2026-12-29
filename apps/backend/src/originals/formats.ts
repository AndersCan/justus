import type { Clock } from "@mantaq/core";
import type { ShownFormat } from "@justus/core";
import type { StreamedMedia } from "../lazy-media.ts";
import { errText } from "../p2p-log.ts";
import type { RangeStream } from "../ports/drive-store.ts";
import type { Files } from "../ports/files.ts";
import type { ClearedRef } from "./cleared-list.ts";
import type { HostConvert } from "./convert-port.ts";
import { createConvertPhoto, mayConvert, type NotMade, photoKeyOf } from "./format-convert.ts";
import { crashNoteFile, createCrashNote } from "./format-crash-note.ts";
import type { OriginalRef } from "./open-original.ts";
import { createShownFormats, type WaitOptions } from "./shown-formats.ts";

/** What this needs of the photo store. */
export interface FormatsPort {
  fs: Files;
  clock: Clock;
  /** Outlives the app's cache. */
  storageDir: string;
  cacheDir: string;
  /** Another version tries again a photo on which the app ended. */
  appVersion: string;
  /** Undefined where nothing converts, as on a computer. */
  convert: HostConvert | undefined;
  /** Whether this many bytes fit and leave the phone the free space it needs. */
  hasRoom(bytes: number): boolean;
  /** The page keeps the small picture of this one. */
  onCannotShow(photo: OriginalRef): void;
}

export interface OpenShownOptions extends WaitOptions {
  /** Fetches the original first when it is not here. */
  openOriginal(): Promise<StreamedMedia>;
  /** The person took it off this phone. */
  isCleared(): boolean;
  /** Whether the photo is still in an album on this phone. */
  isListed(): boolean;
}

/** Shows originals on this phone. One its page cannot draw is made into a JPEG for this screen only. */
export interface Formats {
  /** The page told what it can draw. */
  setShown(formats: readonly ShownFormat[]): void;
  /**
   * The original, or a JPEG of it when the page cannot draw it. Rejects when nobody waits any more, or when this phone
   * cannot show it, which the page was told.
   */
  open(photo: OriginalRef, options: OpenShownOptions): Promise<StreamedMedia>;
  /** Whether this phone is known to be unable to show it. */
  cannotShow(photo: OriginalRef): boolean;
  /** The photos of an album that have a JPEG here now. */
  convertedIn(folderId: string): OriginalRef[];
  /** Deletes the JPEG of a photo that left its album. */
  forget(photo: ClearedRef): void;
  /** Deletes the JPEGs of an album's photos. One that is needed again is made again. */
  forgetAlbum(folderId: string): void;
}

/** So many JPEGs are kept for going back to a photo. They are gone after a restart. */
export const MAX_KEPT = 10;

interface KeptJpeg {
  photo: OriginalRef;
  path: string;
}

export function createFormats(port: FormatsPort): Formats {
  const { fs, convert } = port;
  const shown = createShownFormats(port.clock);
  const note = createCrashNote({ fs, file: crashNoteFile(port) });
  const convertPhoto = createConvertPhoto({
    fs,
    workFolder: `${port.cacheDir}/converting`,
    note,
    convert: convert ?? (() => Promise.resolve("cannot")),
    hasRoom: port.hasRoom,
  });
  /** By `photoKeyOf`, the one used last at the end. */
  const kept = new Map<string, KeptJpeg>();
  /** By `photoKeyOf`: the converter said that it never can. */
  const refused = new Set<string>();
  let lastTurn: Promise<unknown> = Promise.resolve();

  function drop(key: string, jpeg: KeptJpeg): void {
    kept.delete(key);
    fs.rmSync(jpeg.path, { force: true });
  }

  function cannotShow(photo: OriginalRef): boolean {
    const { facts } = photo;
    if (facts.format === "other" || shown.canShow(facts.format) !== false) return false;
    const key = photoKeyOf(photo);
    return convert === undefined || !mayConvert(facts) || refused.has(key) || note.hasCrashed(key);
  }

  async function makeJpeg(
    photo: OriginalRef,
    options: OpenShownOptions,
  ): Promise<string | NotMade> {
    const key = photoKeyOf(photo);
    const known = kept.get(key);
    // The system may empty the app's cache at any time.
    const isHere = known !== undefined && fs.existsSync(known.path);
    const made = isHere ? known : await convertPhoto(photo);
    if (typeof made === "string") return made;
    const jpeg = { photo, path: made.path };
    if (!options.isListed()) {
      drop(key, jpeg);
      throw new Error("the photo left the album");
    }
    kept.delete(key);
    kept.set(key, jpeg);
    for (const [oldest, old] of [...kept].slice(0, -MAX_KEPT)) drop(oldest, old);
    return jpeg.path;
  }

  /** One at a time, as each takes hundreds of MB. One that nobody waits for any more is passed over. */
  function convertInTurn(photo: OriginalRef, options: OpenShownOptions): Promise<StreamedMedia> {
    const turn = lastTurn.then(async () => {
      if (!options.isWanted()) throw new Error("nobody waits for the photo");
      const path = cannotShow(photo) ? "cannot" : await makeJpeg(photo, options);
      if (path === "cannot") refused.add(photoKeyOf(photo));
      if (path === "cannot" || path === "later") throw new Error(`this phone answered ${path}`);
      return toMedia(path);
    });
    lastTurn = turn.catch(() => {});
    return turn;
  }

  function toMedia(path: string): StreamedMedia {
    return {
      size: fs.statSync(path).size,
      mime: "image/jpeg",
      stream: () => Promise.resolve(fs.createReadStream(path) as unknown as RangeStream),
    };
  }

  return {
    setShown: (formats) => shown.set(formats),
    cannotShow,
    async open(photo, options) {
      const { format } = photo.facts;
      if (format === "other" || (await shown.waitToShow(format, options))) {
        return options.openOriginal();
      }
      if (options.isCleared() && cannotShow(photo)) {
        port.onCannotShow(photo);
        throw new Error("a cleared photo is not fetched for a phone that cannot show it");
      }
      await options.openOriginal();
      return convertInTurn(photo, options).catch((error: unknown) => {
        console.error(`[justus] a photo was not converted: ${errText(error)}`);
        if (options.isWanted()) port.onCannotShow(photo);
        throw error;
      });
    },
    convertedIn: (folderId) =>
      [...kept.values()].flatMap(({ photo }) => (photo.folderId === folderId ? [photo] : [])),
    forget({ folderId, driveKey, id }) {
      for (const [key, jpeg] of [...kept]) {
        const { photo } = jpeg;
        const isIt = photo.folderId === folderId && photo.drive.key === driveKey && photo.id === id;
        if (isIt) drop(key, jpeg);
      }
    },
    forgetAlbum(folderId) {
      for (const [key, jpeg] of [...kept]) if (jpeg.photo.folderId === folderId) drop(key, jpeg);
    },
  };
}
