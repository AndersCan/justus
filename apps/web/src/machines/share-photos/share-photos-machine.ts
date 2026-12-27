import { MAX_PICK } from "@justus/core";
import { Actor, event, machine, state } from "@mantaq/core";

/**
 * Send your own photos and videos to another app through the phone's share sheet: one from its own
 * page, or several picked in the album. Each is written as a file first, then the sheet opens once
 * with all of them.
 */

/** The album the photos are in, and which of them to share, in the order picked. */
export type PhotosToShare = { folderId: string; ids: string[] };

export type SharePhotosPort = {
  /** Writes one photo as a file of the share `batch` and answers with its name. Rejects when it cannot. */
  copyOut(options: { id: string; folderId: string; batch: string }): Promise<string>;
  /** Opens the share sheet with the files. Rejects when it could not be shown. */
  openSheet(options: { batch: string; names: string[] }): Promise<void>;
  /** A new name for a share. */
  newBatch(): string;
};

const examplePort: SharePhotosPort = {
  copyOut: ({ id }) => Promise.resolve(`justus-${id}.jpg`),
  openSheet: () => Promise.resolve(),
  newBatch: () => "batch",
};

/** `failures`: why each photo without a file has none. `fromPicks`: the photos were picked in the album. */
type SharePhotosContext = PhotosToShare & {
  names: string[];
  failures: string[];
  fromPicks: boolean;
};

/** How the preparing ended, once the sheet is open or could not be. */
export type ShareTally = {
  shared: number;
  failures: string[];
  /** Why the sheet did not open. */
  sheetError?: string;
};

/** Nothing is being shared. */
export const notSharing = state("notSharing")();
/** The person picks photos in the album; a tap on one picks it or puts it back. */
export const pickingPhotos = state("pickingPhotos")();
/** The picked photos are written as files, one after another, and then the sheet opens. */
export const preparingFiles = state("preparingFiles")();

/** The person asks to pick photos of an album. */
export const startPicking = event("START_PICKING")<{ folderId: string }>();
/** The person taps a photo of their own. */
export const togglePhoto = event("TOGGLE_PHOTO")<{ id: string }>();
/** The person shares what they picked. */
export const sharePicked = event("SHARE_PICKED")();
/** The person shares one photo from its own page. */
export const shareNow = event("SHARE_NOW")<PhotosToShare>();
/** The person stops, or leaves the album. */
export const cancel = event("CANCEL")();
/** A photo that was picked is gone from the album. */
export const photosGone = event("PHOTOS_GONE")<{ ids: string[] }>();
/** One photo is a file now. */
const fileReady = event("FILE_READY")<{ name: string }>();
/** One photo could not be made a file; the rest still are. */
const fileFailed = event("FILE_FAILED")<{ message: string }>();
/** The sheet is open, or there was nothing to open it with, or it did not open. */
const sheetTried = event("SHEET_TRIED")<{ error?: string }>();

/** The sheet opened, or did not, so the app can say what was left out. */
export const photosShared = event("PHOTOS_SHARED")<ShareTally>();

export const nothingShared: SharePhotosContext = {
  folderId: "",
  ids: [],
  names: [],
  failures: [],
  fromPicks: false,
};

/** The port is injected so tests and the flow page can drive the machine. */
export const sharePhotosMachine = machine("sharePhotos", {
  create: (options: { port?: SharePhotosPort }) => {
    const { port = examplePort } = options;
    return Actor({
      inputs: [startPicking, togglePhoto, sharePicked, shareNow, cancel, photosGone],
      internal: [fileReady, fileFailed, sheetTried],
      outputs: [photosShared],
      states: [notSharing, pickingPhotos, preparingFiles],
      initial: notSharing,
      context: nothingShared,
      setup: (m) => {
        /** The album is opened, with nothing picked yet. */
        m.state(notSharing)
          .on(startPicking, {
            to: [pickingPhotos],
            handler: (e, { context }) => {
              context.set({ ...nothingShared, folderId: e.payload.folderId });
              return { state: pickingPhotos };
            },
          })
          /** The photos from its own page go to the sheet. No photos: nothing happens. */
          .on(shareNow, {
            to: [preparingFiles],
            handler: (e, { context }) => {
              if (e.payload.ids.length === 0) return {};
              context.set({ ...nothingShared, ...e.payload });
              return { state: preparingFiles };
            },
          });

        m.state(pickingPhotos)
          /** A new photo goes last; a picked one is taken out. Past `MAX_PICK` picked, a new one is ignored. */
          .on(togglePhoto, {
            handler: (e, { context }) => {
              const now = context.get();
              const { id } = e.payload;
              if (now.ids.includes(id)) {
                context.set({ ...now, ids: now.ids.filter((picked) => picked !== id) });
              } else if (now.ids.length < MAX_PICK) {
                context.set({ ...now, ids: [...now.ids, id] });
              }
              return {};
            },
          })
          /** The photos that are gone leave the picks; the others keep their order. */
          .on(photosGone, {
            handler: (e, { context }) => {
              const now = context.get();
              context.set({ ...now, ids: now.ids.filter((id) => !e.payload.ids.includes(id)) });
              return {};
            },
          })
          /** The picked photos go to the sheet. Nothing picked: nothing happens. */
          .on(sharePicked, {
            to: [preparingFiles],
            handler: (_e, { context }) => {
              const now = context.get();
              if (now.ids.length === 0) return {};
              context.set({ ...now, fromPicks: true });
              return { state: preparingFiles };
            },
          })
          /** The photos from its own page replace the picks. No photos: nothing happens. */
          .on(shareNow, {
            to: [preparingFiles],
            handler: (e, { context }) => {
              if (e.payload.ids.length === 0) return {};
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
          /** One batch; each photo is written in turn; the sheet opens once with the names, unless there are none. */
          .effect({
            name: "preparingFiles",
            sends: [fileReady, fileFailed, sheetTried],
            fn: async ({ signal, emit, context }) => {
              const { folderId, ids } = context.get();
              const batch = port.newBatch();
              const names: string[] = [];
              for (const id of ids) {
                if (signal.aborted) return;
                const written = await port.copyOut({ id, folderId, batch }).then(
                  (name) => {
                    names.push(name);
                    return fileReady.create({ name });
                  },
                  (error: unknown) =>
                    fileFailed.create({
                      message: error instanceof Error ? error.message : String(error),
                    }),
                );
                if (signal.aborted) return;
                emit(written);
              }
              if (signal.aborted) return;
              if (names.length === 0) {
                emit(sheetTried.create({}));
                return;
              }
              const error = await port.openSheet({ batch, names }).then(
                () => undefined,
                (reason: unknown) => (reason instanceof Error ? reason.message : String(reason)),
              );
              if (signal.aborted) return;
              emit(sheetTried.create(error === undefined ? {} : { error }));
            },
          })
          /** The photo is a file now, and its name is kept for the sheet. */
          .on(fileReady, {
            handler: (e, { context }) => {
              const now = context.get();
              context.set({ ...now, names: [...now.names, e.payload.name] });
              return {};
            },
          })
          /** The photo is left out, and the reason is kept for the end. */
          .on(fileFailed, {
            handler: (e, { context }) => {
              const now = context.get();
              context.set({ ...now, failures: [...now.failures, e.payload.message] });
              return {};
            },
          })
          /**
           * The app is told how many files the sheet got, and why any were left out. When it got none,
           * the photos picked in the album are still picked, so the person can try again.
           */
          .on(sheetTried, {
            to: [notSharing, pickingPhotos],
            handler: (e, { context }) => {
              const now = context.get();
              const { error } = e.payload;
              const shared = error === undefined ? now.names.length : 0;
              const pickAgain = shared === 0 && now.fromPicks;
              const { folderId, ids } = now;
              context.set(pickAgain ? { ...nothingShared, folderId, ids } : nothingShared);
              const tally: ShareTally = {
                shared,
                failures: now.failures,
                ...(error === undefined ? {} : { sheetError: error }),
              };
              return {
                state: pickAgain ? pickingPhotos : notSharing,
                emit: [photosShared.create(tally)],
              };
            },
          })
          /** Nothing more is written and the sheet never opens; nothing is said. */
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
