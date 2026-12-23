import { Actor, event, machine, state } from "@mantaq/core";

/**
 * Copy your own photos from one album to another. Only photos this phone added
 * can go: anyone else's were shared with the first album alone.
 */

/** The album the photos are in, and which of them to copy, the first to add first. */
export type PhotosToCopy = {
  fromFolderId: string;
  ids: string[];
  /** Which of `ids` are videos, so the app names what it copied; none when unset. */
  videoIds?: string[];
};

/** The album the photos go to. */
export type CopyTarget = { folderId: string; name: string };

export type CopyPhotosPort = {
  /** Copies one photo; `copied` is false when the other album has it already. "stopped": the person stopped it, and nothing of it is there. Rejects when it cannot. */
  copyPhoto(options: {
    id: string;
    from: string;
    to: string;
  }): Promise<{ copied: boolean } | "stopped">;
};

const examplePort: CopyPhotosPort = { copyPhoto: () => Promise.resolve({ copied: true }) };

/** How each photo ended up. A video counts as one, and `copiedVideos` and `videosThere` say how many were videos. */
export type CopyTally = {
  copied: number;
  copiedVideos: number;
  alreadyThere: number;
  videosThere: number;
  /** Each photo that could not be copied. */
  failures: CopyFailure[];
};

/** Why one photo or video was left out. */
export type CopyFailure = { message: string; isVideo: boolean };

/** `isStopping`: no photo after the one on its way is copied. */
type CopyPhotosContext = Required<PhotosToCopy> & CopyTally & { isStopping: boolean };

/** No photos are being copied. */
const notCopying = state("notCopying")();
/** The person picks the album their photos go to. */
const choosingAlbumToCopyTo = state("choosingAlbumToCopyTo")();
/** The photos are copied one after another. */
const copyingPhotos = state("copyingPhotos")<CopyTarget>();

/** The person taps "Copy to another album" on a photo, or on what they added to an album. */
export const startCopy = event("START_COPY")<PhotosToCopy>();
/** The person taps an album. */
export const copyTo = event("COPY_TO")<CopyTarget>();
/** The person closes the sheet; while photos are copied, this stops the copying. */
export const cancel = event("CANCEL")();
/** One photo is in the other album, now or from before. */
const photoCopied = event("PHOTO_COPIED")<{ copied: boolean; isVideo: boolean }>();
/** One photo could not be copied; the rest still are. */
const photoFailed = event("PHOTO_FAILED")<CopyFailure>();
/** Every photo had its turn, or the copying was stopped. */
const allTried = event("ALL_TRIED")();

/** The copying ended or was stopped, so the app can say what happened. */
export const photosCopied = event("PHOTOS_COPIED")<CopyTally & { name: string }>();

/** A new copy was asked for while a stopped one is still ending, so the app says to wait. */
export const lastCopyStillRuns = event("LAST_COPY_STILL_RUNS")<{ name: string }>();

const nothing: CopyPhotosContext = {
  fromFolderId: "",
  ids: [],
  videoIds: [],
  copied: 0,
  copiedVideos: 0,
  alreadyThere: 0,
  videosThere: 0,
  failures: [],
  isStopping: false,
};

function tallyOf(tally: CopyTally): CopyTally {
  const { copied, copiedVideos, alreadyThere, videosThere, failures } = tally;
  return { copied, copiedVideos, alreadyThere, videosThere, failures };
}

/** The port is injected so tests and the flow page can drive the machine. */
export const copyPhotosMachine = machine("copyPhotos", {
  create: (options: { port?: CopyPhotosPort }) => {
    const { port = examplePort } = options;
    return Actor({
      inputs: [startCopy, copyTo, cancel],
      internal: [photoCopied, photoFailed, allTried],
      outputs: [photosCopied, lastCopyStillRuns],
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
              const { fromFolderId, ids, videoIds } = context.get();
              for (const id of ids) {
                if (signal.aborted || context.get().isStopping) break;
                const isVideo = videoIds.includes(id);
                const ended = await port
                  .copyPhoto({ id, from: fromFolderId, to: current.payload.folderId })
                  .then(
                    (result) =>
                      result === "stopped"
                        ? undefined
                        : photoCopied.create({ copied: result.copied, isVideo }),
                    (error: unknown) => {
                      const message = error instanceof Error ? error.message : String(error);
                      return photoFailed.create({ message, isVideo });
                    },
                  );
                if (!ended) break;
                if (!signal.aborted) emit(ended);
              }
              if (!signal.aborted) emit(allTried.create());
            },
          })
          /** The count goes up. */
          .on(photoCopied, {
            handler: (e, { context }) => {
              const now = context.get();
              const videos = e.payload.isVideo ? 1 : 0;
              context.set(
                e.payload.copied
                  ? { ...now, copied: now.copied + 1, copiedVideos: now.copiedVideos + videos }
                  : {
                      ...now,
                      alreadyThere: now.alreadyThere + 1,
                      videosThere: now.videosThere + videos,
                    },
              );
              return {};
            },
          })
          /** The count goes up, and the reason is kept for the end. */
          .on(photoFailed, {
            handler: (e, { context }) => {
              const now = context.get();
              context.set({ ...now, failures: [...now.failures, e.payload] });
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
          /** The photo on its way is stopped, or counted when it had just landed; the rest stay out. */
          .on(cancel, {
            handler: (_e, { context }) => {
              context.set({ ...context.get(), isStopping: true });
              return {};
            },
          })
          /** The sheet is gone, but the stopped copy is not done: nothing new starts. */
          .on(startCopy, {
            handler: (_e, { state: current }) => ({
              emit: [lastCopyStillRuns.create({ name: current.payload.name })],
            }),
          });
      },
    });
  },
});
