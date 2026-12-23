import { Actor, event, machine, state } from "@mantaq/core";

/**
 * Copy your own photos from one album to another. Only photos this phone added
 * can go: anyone else's were shared with the first album alone.
 */

/** The album the photos are in, and which of them to copy. */
export type PhotosToCopy = { fromFolderId: string; ids: string[] };

/** The album the photos go to. */
export type CopyTarget = { folderId: string; name: string };

export type CopyPhotosPort = {
  /** Copies one photo; `copied` is false when the other album has it already. Rejects when it cannot. */
  copyPhoto(options: { id: string; from: string; to: string }): Promise<{ copied: boolean }>;
};

const examplePort: CopyPhotosPort = { copyPhoto: () => Promise.resolve({ copied: true }) };

/** How each photo ended up. */
export type CopyTally = { copied: number; alreadyThere: number; failed: number; message?: string };

type CopyPhotosContext = PhotosToCopy & CopyTally;

/** No photos are being copied. */
const notCopying = state("notCopying")();
/** The person picks the album their photos go to. */
const choosingAlbumToCopyTo = state("choosingAlbumToCopyTo")();
/** The photos are copied one after another. */
const copyingPhotos = state("copyingPhotos")<CopyTarget>();

/** The person taps "Copy to another album" on a photo, or "Copy your photos to another album" on an album. */
export const startCopy = event("START_COPY")<PhotosToCopy>();
/** The person taps an album. */
export const copyTo = event("COPY_TO")<CopyTarget>();
/** The person closes the sheet; while photos are copied, this stops after the current one. */
export const cancel = event("CANCEL")();
/** One photo is in the other album, now or from before. */
const photoCopied = event("PHOTO_COPIED")<{ copied: boolean }>();
/** One photo could not be copied; the rest still are. */
const photoFailed = event("PHOTO_FAILED")<{ message: string }>();
/** Every photo had its turn. */
const allTried = event("ALL_TRIED")();

/** The copying ended or was stopped, so the app can say what happened. */
export const photosCopied = event("PHOTOS_COPIED")<CopyTally & { name: string }>();

const nothing: CopyPhotosContext = {
  fromFolderId: "",
  ids: [],
  copied: 0,
  alreadyThere: 0,
  failed: 0,
};

function tallyOf(tally: CopyTally): CopyTally {
  const { copied, alreadyThere, failed, message } = tally;
  return { copied, alreadyThere, failed, ...(message === undefined ? {} : { message }) };
}

/** The port is injected so tests and the flow page can drive the machine. */
export const copyPhotosMachine = machine("copyPhotos", {
  create: (options: { port?: CopyPhotosPort }) => {
    const { port = examplePort } = options;
    return Actor({
      inputs: [startCopy, copyTo, cancel],
      internal: [photoCopied, photoFailed, allTried],
      outputs: [photosCopied],
      states: [notCopying, choosingAlbumToCopyTo, copyingPhotos],
      initial: notCopying,
      context: nothing,
      setup: (m) => {
        /** The sheet with the other albums opens. */
        m.state(notCopying).on(startCopy, {
          to: [choosingAlbumToCopyTo],
          handler: (e, { context }) => {
            context.set({ ...nothing, ...e.payload });
            return { state: choosingAlbumToCopyTo };
          },
        });

        m.state(choosingAlbumToCopyTo)
          /** The copying starts. */
          .on(copyTo, {
            to: [copyingPhotos],
            handler: (e) => ({ state: copyingPhotos.create(e.payload) }),
          })
          /** Nothing is copied. */
          .on(cancel, { to: [notCopying], handler: () => ({ state: notCopying }) });

        m.state(copyingPhotos)
          /** One at a time, so stopping leaves no half photo. */
          .effect({
            name: "copyingPhotos",
            sends: [photoCopied, photoFailed, allTried],
            fn: async ({ signal, emit, context, state: current }) => {
              const { fromFolderId, ids } = context.get();
              for (const id of ids) {
                if (signal.aborted) return;
                const ended = await port
                  .copyPhoto({ id, from: fromFolderId, to: current.payload.folderId })
                  .then(photoCopied.create, (error: unknown) => {
                    const message = error instanceof Error ? error.message : String(error);
                    return photoFailed.create({ message });
                  });
                if (!signal.aborted) emit(ended);
              }
              if (!signal.aborted) emit(allTried.create());
            },
          })
          /** The count goes up. */
          .on(photoCopied, {
            handler: (e, { context }) => {
              const now = context.get();
              context.set(
                e.payload.copied
                  ? { ...now, copied: now.copied + 1 }
                  : { ...now, alreadyThere: now.alreadyThere + 1 },
              );
              return {};
            },
          })
          /** The count goes up, and the reason is kept for the end. */
          .on(photoFailed, {
            handler: (e, { context }) => {
              const now = context.get();
              context.set({ ...now, failed: now.failed + 1, message: e.payload.message });
              return {};
            },
          })
          /** The app says how many went. */
          .on(allTried, {
            to: [notCopying],
            handler: (_e, { context, state: current }) => ({
              state: notCopying,
              emit: [
                photosCopied.create({ ...tallyOf(context.get()), name: current.payload.name }),
              ],
            }),
          })
          /** The photos already copied stay, and the app says how many. */
          .on(cancel, {
            to: [notCopying],
            handler: (_e, { context, state: current }) => ({
              state: notCopying,
              emit: [
                photosCopied.create({ ...tallyOf(context.get()), name: current.payload.name }),
              ],
            }),
          });
      },
    });
  },
});
