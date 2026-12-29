import { type FolderSummary, MAX_PICK } from "@justus/core";
import { Actor, type Clock, event, machine, state } from "@mantaq/core";
import { codeOf } from "../actor-utils";

/**
 * Send photos and videos to another app through the phone's share sheet, or save them outside Justus:
 * one from its own page, or several picked in the album. Each is written as a file first, then all of
 * them go to the sheet, or are saved, at once.
 */

/** Ids can be copied by another person in the album, so a photo is told by its adder too. */
export type PickedPhoto = { id: string; memberKey: string };

/** Where the photos go: to the phone's share sheet, or to its Photos (a computer's Downloads). */
export type Aim = "share" | "save";

/** The album the photos are in, and which of them to send, in the order picked. */
export type PhotosToShare = { folderId: string; photos: PickedPhoto[]; aim: Aim };

type ShareFiles = { batch: string; names: string[] };

export type SharePhotosPort = {
  /** Writes one photo as a file of the share `batch` and answers with its name. Rejects when it cannot. */
  copyOut(options: PickedPhoto & { folderId: string; batch: string }): Promise<string>;
  /** Opens the share sheet with the files. Rejects when it could not be shown. */
  openSheet(files: ShareFiles): Promise<void>;
  /** Saves the files outside Justus and answers with how many: the phone can have no place for some. Rejects when it could not. */
  save(files: ShareFiles): Promise<number>;
  /** Stops what is still being written for the share, and deletes its files. */
  clear(batch: string): void;
  /** A new name for a share. */
  newBatch(): string;
};

const examplePort: SharePhotosPort = {
  copyOut: ({ id }) => Promise.resolve(`justus-${id}.jpg`),
  openSheet: () => Promise.resolve(),
  save: (files) => Promise.resolve(files.names.length),
  clear: () => undefined,
  newBatch: () => "batch",
};

export type Failure = { code: string; message: string };

function failureOf(error: unknown): Failure {
  return { code: codeOf(error), message: error instanceof Error ? error.message : String(error) };
}

/** What an album holds: it decides which of its photos can be picked. */
type HeldKind = FolderSummary["kind"];
/** That the Admin removed this person decides it too. */
type AlbumNotice = FolderSummary["notice"];

/**
 * `kind`, `notice`: of the album the photos are picked in. `failures`: why each photo without a file has none.
 * `leftOut`: those photos.
 * `fromPicks`: the photos were picked in the album. `isLong`: writing the files is no flash.
 */
type SharePhotosContext = PhotosToShare & {
  kind: HeldKind;
  notice?: AlbumNotice;
  names: string[];
  failures: Failure[];
  leftOut: PickedPhoto[];
  fromPicks: boolean;
  isLong: boolean;
};

/** Files that are here are written within this time, and nothing needs to be shown. */
export const LONG_AFTER_MS = 500;

/** How it ended, once the sheet is open, the files are saved, or neither could be done. */
export type ShareTally = {
  aim: Aim;
  /** How many files the sheet got, or were saved. */
  sent: number;
  failures: Failure[];
  /** The photos of `failures`, when they were shared or saved from their own page. */
  fromOwnPage?: { folderId: string; photos: PickedPhoto[] };
  /** Files that were ready, and that Photos has no place for. Absent when it took all. */
  refused?: number;
  /** Why the sheet did not open, or nothing was saved. */
  lastError?: Failure;
};

export function isSamePick(a: PickedPhoto, b: PickedPhoto): boolean {
  return a.id === b.id && a.memberKey === b.memberKey;
}

/** Nothing is being shared. */
export const notSharing = state("notSharing")();
/** The person picks photos in the album; a tap on one picks it or puts it back. */
export const pickingPhotos = state("pickingPhotos")();
/** The picked photos are written as files, one after another, and then shared or saved. */
export const preparingFiles = state("preparingFiles")();

/** The person asks to pick photos of an album. */
export const startPicking = event("START_PICKING")<{
  folderId: string;
  kind: HeldKind;
  notice?: AlbumNotice;
}>();
/** The person taps a photo that may leave the album. */
export const togglePhoto = event("TOGGLE_PHOTO")<PickedPhoto>();
/** The person shares or saves what they picked. */
export const sharePicked = event("SHARE_PICKED")<{ aim: Aim }>();
/** The person shares or saves one photo from its own page. */
export const shareNow = event("SHARE_NOW")<PhotosToShare>();
/** The person stops, or leaves the album. */
export const cancel = event("CANCEL")();
/** A photo that was picked is gone from the album. */
export const photosGone = event("PHOTOS_GONE")<{ photos: PickedPhoto[] }>();
/** One photo is a file now. */
const fileReady = event("FILE_READY")<{ name: string }>();
/** One photo could not be made a file; the rest still are. */
const fileFailed = event("FILE_FAILED")<{ photo: PickedPhoto; why: Failure }>();
/** The files are still being written. */
const tookLong = event("TOOK_LONG")();
/** The sheet is open or the files are saved; or there were no files, or it failed. */
const filesSent = event("FILES_SENT")<{ sent: number; error?: Failure }>();

/** The photos were shared or saved, or were not, so the app can say what was left out. */
export const photosShared = event("PHOTOS_SHARED")<ShareTally>();

export const nothingShared: SharePhotosContext = {
  folderId: "",
  kind: undefined,
  photos: [],
  aim: "share",
  names: [],
  failures: [],
  leftOut: [],
  fromPicks: false,
  isLong: false,
};

interface SendOptions {
  aim: Aim;
  port: SharePhotosPort;
}

/** Answers with how many files the sheet got, or were saved. */
async function sendFiles(files: ShareFiles, options: SendOptions): Promise<number> {
  const { aim, port } = options;
  if (aim === "save") return port.save(files);
  await port.openSheet(files);
  return files.names.length;
}

/** The port and the clock are injected so tests and the flow page can drive the machine. */
export const sharePhotosMachine = machine("sharePhotos", {
  create: (options: { clock: Clock; port?: SharePhotosPort }) => {
    const { clock, port = examplePort } = options;
    return Actor({
      inputs: [startPicking, togglePhoto, sharePicked, shareNow, cancel, photosGone],
      internal: [fileReady, fileFailed, tookLong, filesSent],
      outputs: [photosShared],
      states: [notSharing, pickingPhotos, preparingFiles],
      initial: notSharing,
      context: nothingShared,
      clock,
      setup: (m) => {
        /** The album is opened, with nothing picked yet. */
        m.state(notSharing)
          .on(startPicking, {
            to: [pickingPhotos],
            handler: (e, { context }) => {
              context.set({ ...nothingShared, ...e.payload });
              return { state: pickingPhotos };
            },
          })
          /** The photo from its own page is shared or saved. No photos: nothing happens. */
          .on(shareNow, {
            to: [preparingFiles],
            handler: (e, { context }) => {
              if (e.payload.photos.length === 0) return {};
              context.set({ ...nothingShared, ...e.payload });
              return { state: preparingFiles };
            },
          });

        m.state(pickingPhotos)
          /** A new photo goes last; a picked one is taken out. Past `MAX_PICK` picked, a new one is ignored. */
          .on(togglePhoto, {
            handler: (e, { context }) => {
              const now = context.get();
              const others = now.photos.filter((picked) => !isSamePick(picked, e.payload));
              if (others.length < now.photos.length) {
                context.set({ ...now, photos: others });
              } else if (now.photos.length < MAX_PICK) {
                context.set({ ...now, photos: [...now.photos, e.payload] });
              }
              return {};
            },
          })
          /** The photos that are gone leave the picks; the others keep their order. */
          .on(photosGone, {
            handler: (e, { context }) => {
              const now = context.get();
              const gone = e.payload.photos;
              const left = now.photos.filter((picked) => !gone.some((g) => isSamePick(g, picked)));
              context.set({ ...now, photos: left });
              return {};
            },
          })
          /** The picked photos are shared or saved. Nothing picked: nothing happens. */
          .on(sharePicked, {
            to: [preparingFiles],
            handler: (e, { context }) => {
              const now = context.get();
              if (now.photos.length === 0) return {};
              context.set({ ...now, aim: e.payload.aim, fromPicks: true });
              return { state: preparingFiles };
            },
          })
          /** The photos from its own page replace the picks. No photos: nothing happens. */
          .on(shareNow, {
            to: [preparingFiles],
            handler: (e, { context }) => {
              if (e.payload.photos.length === 0) return {};
              context.set({ ...nothingShared, ...e.payload });
              return { state: preparingFiles };
            },
          })
          /** Nothing is kept. */
          .on(cancel, {
            to: [notSharing],
            handler: (_e, { context }) => {
              context.set(nothingShared);
              return { state: notSharing };
            },
          });

        m.state(preparingFiles)
          /**
           * One batch; each photo is written in turn; then the sheet opens once with the names, or they are
           * saved, unless there are none. Left before that, or once saved, the files are deleted. A sheet
           * needs them from the moment it is asked to open, also when the person leaves the page meanwhile.
           */
          .effect({
            name: "preparingFiles",
            sends: [fileReady, fileFailed, filesSent],
            fn: async ({ signal, emit, context }) => {
              const { folderId, photos, aim } = context.get();
              const batch = port.newBatch();
              const names: string[] = [];
              let isOver = false;
              signal.addEventListener("abort", () => {
                if (!isOver) port.clear(batch);
              });
              for (const photo of photos) {
                const written = await port.copyOut({ ...photo, folderId, batch }).then(
                  (name) => {
                    names.push(name);
                    return fileReady.create({ name });
                  },
                  (error: unknown) => fileFailed.create({ photo, why: failureOf(error) }),
                );
                if (signal.aborted) return;
                emit(written);
              }
              if (aim === "share" && names.length > 0) isOver = true;
              const ended =
                names.length === 0
                  ? filesSent.create({ sent: 0 })
                  : await sendFiles({ batch, names }, { aim, port }).then(
                      (sent) => filesSent.create({ sent }),
                      (error: unknown) => filesSent.create({ sent: 0, error: failureOf(error) }),
                    );
              if (aim === "share" && ended.payload.error !== undefined) port.clear(batch);
              if (signal.aborted) return;
              isOver = true;
              if (aim === "save") port.clear(batch);
              emit(ended);
            },
          })
          /** A photo that has to be fetched first can take long, and then the person sees that it is on its way. */
          .effect({
            name: "waitingLong",
            sends: [tookLong],
            fn: ({ signal, emit }) => {
              clock.setTimeout(LONG_AFTER_MS, { cb: () => emit(tookLong.create()), signal });
            },
          })
          /** The files are not ready after a while. The wait goes on, and the page says it is getting them ready. */
          .on(tookLong, {
            handler: (_e, { context }) => {
              context.set({ ...context.get(), isLong: true });
              return {};
            },
          })
          /** The photo is a file now, and its name is kept for the end. */
          .on(fileReady, {
            handler: (e, { context }) => {
              const now = context.get();
              context.set({ ...now, names: [...now.names, e.payload.name] });
              return {};
            },
          })
          /** The photo is left out, and it and the reason are kept for the end. */
          .on(fileFailed, {
            handler: (e, { context }) => {
              const now = context.get();
              const { photo, why } = e.payload;
              const leftOut = [...now.leftOut, photo];
              context.set({ ...now, failures: [...now.failures, why], leftOut });
              return {};
            },
          })
          /**
           * The app is told how many files were shared or saved, and why any were left out. Of photos picked in
           * the album, those left out are still picked, so the person sees which they are and can try again.
           */
          .on(filesSent, {
            to: [notSharing, pickingPhotos],
            handler: (e, { context }) => {
              const now = context.get();
              const { folderId, kind, notice, aim, names, failures } = now;
              const { sent, error } = e.payload;
              const photos = sent === 0 ? now.photos : now.leftOut;
              const pickAgain = now.fromPicks && photos.length > 0;
              const album = { folderId, kind, notice };
              context.set(pickAgain ? { ...nothingShared, ...album, photos } : nothingShared);
              const tally: ShareTally = { aim, sent, failures };
              if (!now.fromPicks && failures.length > 0) {
                tally.fromOwnPage = { folderId, photos: now.leftOut };
              }
              if (error !== undefined) tally.lastError = error;
              else if (sent < names.length) tally.refused = names.length - sent;
              return {
                state: pickAgain ? pickingPhotos : notSharing,
                emit: [photosShared.create(tally)],
              };
            },
          })
          /** Nothing more is written, shared or saved, and nothing is said. */
          .on(cancel, {
            to: [notSharing],
            handler: (_e, { context }) => {
              context.set(nothingShared);
              return { state: notSharing };
            },
          });
      },
    });
  },
});
