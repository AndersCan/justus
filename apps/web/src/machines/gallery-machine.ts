import { Actor, event, state, type Snapshot, machine } from "@mantaq/core";
import type { Photo, SyncStatus } from "@justus/core";
import { gateway } from "../gateway";
import { fatalErrorOf, runInvoke, stateNameOf } from "./actor-utils";

/**
 * The gallery state machine. All gallery state lives here (a mantaq actor);
 * its context holds the remove id the effects read. The shell
 * (gateway) performs plugin invokes; this actor owns the flow. Every invoke
 * is wrapped so a transport failure surfaces as a modeled failure event —
 * never an unhandled rejection (which would wedge the machine in `busy`).
 */

export const GALLERY_STATES = [
  "photosNotLoaded",
  "loadingPhotos",
  "showingPhotos",
  "couldNotLoadPhotos",
  "removingPhoto",
  "couldNotRemovePhoto",
] as const;

const nameOf = stateNameOf(GALLERY_STATES);

/** The backend's code for a photo that is not in the album (already deleted). */
export const PHOTO_GONE_CODE = "justus.photos/not-found";

/** The backend's error code, or "" when the error carries none. */
function codeOf(error: unknown): string {
  if (typeof error === "object" && error !== null && "code" in error) {
    return typeof error.code === "string" ? error.code : "";
  }
  return "";
}

/** The gallery UI's view model as a pure function of the actor snapshot.
 * `busy` is exactly "a remove is in flight"; `role` comes from the
 * sync status passed in, so the empty state can be reader-aware. */
export function galleryViewModel(s: Snapshot<GalleryContext>, status: SyncStatus | null) {
  const state = nameOf(s);
  const fatal = fatalErrorOf(s);
  return {
    state,
    busy: state === "removingPhoto",
    /** The photos are shown and nothing is in flight: fine, or the last remove failed. */
    settled: state === "showingPhotos" || state === "couldNotRemovePhoto",
    /** Photos can be picked: settled, or a read or a remove is in flight. */
    canAdd:
      state === "showingPhotos" ||
      state === "couldNotRemovePhoto" ||
      state === "loadingPhotos" ||
      state === "removingPhoto",
    // A failed delete is told by the full view; the reason stays in context.
    error: state === "couldNotRemovePhoto" ? null : (fatal?.message ?? s.context.error),
    fatal: fatal !== null,
    // A held delete is hidden here; held-removes.ts keeps it across a reload.
    photos: shownPhotos(s.context),
    hasList: s.context.hasList,
    role: status?.folder?.role ?? null,
  };
}

/** Whether the album is being told to delete this photo right now; that can no longer be taken back. */
export function isBeingRemoved(snapshot: Snapshot<GalleryContext>, photo: HeldRemove): boolean {
  const { pendingRemove } = snapshot.context;
  return (
    nameOf(snapshot) === "removingPhoto" &&
    pendingRemove !== null &&
    samePhoto(pendingRemove, photo)
  );
}

/** The photos the screens draw: a delete held in its Undo window is already gone from them. */
export function shownPhotos(c: Pick<GalleryContext, "photos" | "heldRemoves">): Photo[] {
  return c.photos.filter((p) => !c.heldRemoves.some((h) => samePhoto(h, p)));
}

/** Photo ids are only unique within an album; the list spans all of them. */
export function samePhoto(
  a: { id: string; folderId?: string },
  b: { id: string; folderId?: string },
): boolean {
  return a.id === b.id && a.folderId === b.folderId;
}

/** Identity of a photo across syncs: every sync brings new Photo objects. */
export function photoKey(photo: { id: string; folderId?: string }): string {
  return `${photo.folderId ?? ""}/${photo.id}`;
}

/** The app has just started and no photos are loaded. */
const photosNotLoaded = state("photosNotLoaded")();
/** The photo list is loading. */
const loadingPhotos = state("loadingPhotos")();
/** Photos are shown and the person can add or remove them. */
const showingPhotos = state("showingPhotos")();
/** The photos could not be loaded; the person can try again. */
const couldNotLoadPhotos = state("couldNotLoadPhotos")();
/** A photo is being removed. */
const removingPhoto = state("removingPhoto")();

/** The photo was not removed; it stays and the person sees why. */
const couldNotRemovePhoto = state("couldNotRemovePhoto")();

/** The app asks for the latest photos, including when the album syncs. */
const load = event("LOAD")();
/** The photo list arrived. */
const loaded = event("PHOTOS_LOADED")<{ photos: Photo[] }>();
/** The photo list could not be loaded. */
const loadFailed = event("LOAD_FAILED")<{ message: string }>();
/** The person removes a photo from the album. */
export const remove = event("REMOVE")<{ id: string; folderId?: string }>();
/** The person deletes a photo; it leaves the list while an Undo window is open. */
export const holdRemove = event("HOLD_REMOVE")<{ id: string; folderId?: string }>();
/** The person takes back a delete that is not sent yet, with Undo or by picking the item again; it shows again. */
const undoRemove = event("UNDO_REMOVE")<{ id: string; folderId?: string }>();
/** The photo was removed. */
const removed = event("REMOVED")<{ id: string; folderId?: string; alreadyGone: boolean }>();
/** A photo was deleted by this phone (not one that was already gone); the viewer says so. */
export const photoDeleted = event("PHOTO_DELETED")<{ id: string; folderId?: string }>();
/** `code`: the backend's, for why the photo stays. */
export type PhotoNotDeleted = { id: string; folderId?: string; code?: string };
/** This phone's delete failed; the viewer says so. */
export const photoNotDeleted = event("PHOTO_NOT_DELETED")<PhotoNotDeleted>();
/** The photo could not be removed. */
const removeFailed = event("REMOVE_FAILED")<{ message: string; code?: string }>();
/** A photo was added by this phone; `photo` is absent for a browser upload, which answers with an id only. */
const photoAdded = event("PHOTO_ADDED")<{ item: HeldRemove; photo?: Photo }>();
/** The person taps Try again after an error. */
const retry = event("RETRY")();
/** The backend pushed a photos change; `at` is when (ms since epoch). */
const synced = event("SYNCED")<{ at: number }>();

type HeldRemove = { id: string; folderId?: string };

type GalleryContext = {
  pendingRemove: HeldRemove | null;
  /** Photos deleted in an Undo window: hidden from the list, not yet sent to the album. */
  heldRemoves: HeldRemove[];
  /** A `photos.changed` push arrived during a list read or a delete: read the list once more after it. */
  reloadAgain: boolean;
  photos: Photo[];
  /** The photo list has arrived. Before that nobody knows how many photos an album has. */
  hasList: boolean;
  /** Photos this phone added while the list loaded; the list that lands may not have them yet. */
  addedWhileLoading: Photo[];
  error: string | null;
  /** When the last `photos.changed` push arrived — feeds the "last synced" hint. */
  lastSyncAt: number | undefined;
};
type GalleryPort = Pick<typeof gateway, "list" | "remove">;

/** The held list without this photo: its delete is sent, failed, or taken back. */
const withoutHold = (held: HeldRemove[], photo: HeldRemove | null): HeldRemove[] =>
  photo ? held.filter((h) => !samePhoto(h, photo)) : held;

/** The photo stays: its delete is no longer held, nor waiting to be sent. */
function withDeleteTakenBack(context: GalleryContext, photo: HeldRemove): GalleryContext {
  const { heldRemoves, pendingRemove } = context;
  return {
    ...context,
    heldRemoves: withoutHold(heldRemoves, photo),
    pendingRemove: pendingRemove && samePhoto(pendingRemove, photo) ? null : pendingRemove,
  };
}

/** Back to idle: the pending remove is cleared, the photos and the error stay. */
const idleContext = (c: GalleryContext, change: Partial<GalleryContext> = {}): GalleryContext => ({
  pendingRemove: null,
  heldRemoves: c.heldRemoves,
  reloadAgain: false,
  photos: c.photos,
  hasList: c.hasList,
  addedWhileLoading: c.addedWhileLoading,
  error: c.error,
  lastSyncAt: c.lastSyncAt,
  ...change,
});

/** The gallery runs through `gateway` so tests and the flow inspector can drive it. */
export const galleryMachine = machine("gallery", {
  create: (options: { gateway?: GalleryPort }) => {
    const port = options.gateway ?? gateway;
    return Actor({
      inputs: [load, remove, holdRemove, undoRemove, retry, synced, photoAdded],
      internal: [loaded, loadFailed, removed, removeFailed],
      outputs: [photoDeleted, photoNotDeleted],
      states: [
        photosNotLoaded,
        loadingPhotos,
        showingPhotos,
        couldNotLoadPhotos,
        removingPhoto,
        couldNotRemovePhoto,
      ],
      initial: photosNotLoaded,
      context: idleContext({
        photos: [],
        hasList: false,
        addedWhileLoading: [],
        error: null,
        heldRemoves: [],
      } as unknown as GalleryContext),
      setup: (m) => {
        m.any()
          /** A photos push arrived: the time is kept for the "last synced" hint, in any state. */
          .on(synced, {
            handler: (e, opts) => {
              opts.context.set({ ...opts.context.get(), lastSyncAt: e.payload.at });
              return {};
            },
          })
          /** A delete starts its Undo window: the photo is hidden in any state, and the album is not told yet. */
          .on(holdRemove, {
            handler: (e, opts) => {
              const c = opts.context.get();
              if (c.heldRemoves.some((h) => samePhoto(h, e.payload))) return {};
              opts.context.set({ ...c, heldRemoves: [...c.heldRemoves, { ...e.payload }] });
              return {};
            },
          })
          /** Undo, or picking the same video again, puts it back in the list; nothing was sent to the album. */
          .on(undoRemove, {
            handler: (e, opts) => {
              opts.context.set(withDeleteTakenBack(opts.context.get(), e.payload));
              return {};
            },
          });
        for (const at of [
          photosNotLoaded,
          loadingPhotos,
          showingPhotos,
          couldNotLoadPhotos,
          removingPhoto,
          couldNotRemovePhoto,
        ]) {
          m.state(at)
            /** A photo was added: it goes on top of the list, and a delete of it not yet sent is taken back. While loading it is also kept for the list that lands. */
            .on(photoAdded, {
              handler: (e, opts) => {
                const { item, photo } = e.payload;
                const c = opts.context.get();
                // A delete already being sent for this photo is left to finish.
                const sending =
                  at === removingPhoto &&
                  c.pendingRemove !== null &&
                  samePhoto(c.pendingRemove, item);
                const taken = sending ? c : withDeleteTakenBack(c, item);
                const loading = at === photosNotLoaded || at === loadingPhotos;
                opts.context.set({
                  ...taken,
                  photos: photo
                    ? [photo, ...taken.photos.filter((p) => !samePhoto(p, photo))]
                    : taken.photos,
                  addedWhileLoading:
                    loading && photo
                      ? [photo, ...taken.addedWhileLoading.filter((p) => !samePhoto(p, photo))]
                      : taken.addedWhileLoading,
                });
                return {};
              },
            });
        }
        m.state(photosNotLoaded)
          /** The first load of photos starts. */
          .on(load, {
            to: [loadingPhotos],
            handler: (_e, opts) => {
              opts.context.set(idleContext(opts.context.get(), { error: null }));
              return { state: loadingPhotos };
            },
          });
        for (const at of [showingPhotos, couldNotRemovePhoto]) {
          m.state(at)
            /** Refreshing the photos starts a reload. */
            .on(load, {
              to: [loadingPhotos],
              handler: (_e, opts) => {
                opts.context.set(idleContext(opts.context.get(), { error: null }));
                return { state: loadingPhotos };
              },
            });
        }
        m.state(couldNotLoadPhotos)
          /** After an error, reloading starts again and clears the error. */
          .on(load, {
            to: [loadingPhotos],
            handler: (_e, opts) => {
              opts.context.set(idleContext(opts.context.get(), { error: null }));
              return { state: loadingPhotos };
            },
          })
          /** Try again after an error reloads the photos. */
          .on(retry, {
            to: [loadingPhotos],
            handler: (_e, opts) => {
              opts.context.set(idleContext(opts.context.get(), { error: null }));
              return { state: loadingPhotos };
            },
          });
        m.state(loadingPhotos)
          /** The photos are fetched from the album. */
          .effect({
            name: "loadingPhotos",
            sends: [loaded, loadFailed],
            fn: ({ signal, emit }) => {
              return runInvoke(
                signal,
                () => port.list(),
                (result) => {
                  const photos = (result as { photos?: Photo[] } | null)?.photos;
                  if (!photos) {
                    emit(loadFailed.create({ message: "list returned no photos" }));
                    return;
                  }
                  emit(loaded.create({ photos }));
                },
                (message) => emit(loadFailed.create({ message })),
              );
            },
          })
          /** The photos are shown. Photos added during the load that the list lacks stay on top, and the list is read once more for them; a delete waiting for the list runs now. */
          .on(loaded, {
            to: [loadingPhotos, showingPhotos, removingPhoto],
            handler: (e, opts) => {
              const c = opts.context.get();
              const lacking = c.addedWhileLoading.filter(
                (p) => !e.payload.photos.some((q) => samePhoto(q, p)),
              );
              const photos = [...lacking, ...e.payload.photos];
              // A push during the read, or a photo the list lacked, reads once more. That read does not carry them again.
              const reloadAgain = c.reloadAgain || lacking.length > 0;
              // A delete confirmed while the list was loading starts now, on the list that just landed.
              if (c.pendingRemove) {
                opts.context.set({
                  ...c,
                  photos,
                  hasList: true,
                  addedWhileLoading: [],
                  reloadAgain,
                  error: null,
                });
                return { state: removingPhoto };
              }
              opts.context.set(
                idleContext(c, { photos, hasList: true, addedWhileLoading: [], error: null }),
              );
              return { state: reloadAgain ? loadingPhotos : showingPhotos };
            },
          })
          /** A delete confirmed while the list is loading waits for the list, then runs. */
          .on(remove, {
            handler: (e, opts) => {
              // The first waiting delete keeps its place; a second would replace it.
              if (opts.context.get().pendingRemove) return {};
              opts.context.set({ ...opts.context.get(), pendingRemove: { ...e.payload } });
              return {};
            },
          })
          /** Loading failed and an error is shown. */
          .on(loadFailed, {
            to: [couldNotLoadPhotos, couldNotRemovePhoto],
            handler: (e, opts) => {
              const c = opts.context.get();
              // The delete never ran: the person is told, as for any failed delete.
              if (c.pendingRemove) {
                opts.context.set(
                  idleContext(c, {
                    error: e.payload.message,
                    heldRemoves: withoutHold(c.heldRemoves, c.pendingRemove),
                  }),
                );
                return {
                  state: couldNotRemovePhoto,
                  emit: [photoNotDeleted.create({ ...c.pendingRemove })],
                };
              }
              opts.context.set(idleContext(c, { error: e.payload.message }));
              return { state: couldNotLoadPhotos };
            },
          });
        for (const at of [loadingPhotos, removingPhoto]) {
          m.state(at)
            /** The album synced while loading or while a delete waits: the photos reload once more afterwards. */
            .on(load, {
              handler: (_e, opts) => {
                opts.context.set({ ...opts.context.get(), reloadAgain: true });
                return {};
              },
            });
        }

        for (const at of [showingPhotos, couldNotRemovePhoto]) {
          m.state(at)
            /** The person removes a photo; the screen shows it is busy. */
            .on(remove, {
              to: [removingPhoto],
              handler: (e, opts) => {
                opts.context.set(
                  idleContext(opts.context.get(), { error: null, pendingRemove: { ...e.payload } }),
                );
                return { state: removingPhoto };
              },
            });
        }
        m.state(removingPhoto)
          /** The photo is deleted from the album. */
          .effect({
            name: "removingPhoto",
            sends: [removed, removeFailed],
            fn: ({ signal, emit, context }) => {
              const pending = context.get().pendingRemove;
              if (!pending) {
                emit(removeFailed.create({ message: "no pending photo to remove" }));
                return;
              }
              let code: string | undefined;
              return runInvoke(
                signal,
                // Already deleted still drops the photo but says nothing: the backend gives the same answer when it cannot find the photo.
                // A role race is restored by the next reload.
                async () => {
                  const [error, result] = await port.remove(pending.id, pending.folderId);
                  code = codeOf(error) || undefined;
                  return code === PHOTO_GONE_CODE ? [null, "alreadyGone"] : [error, result];
                },
                (result) =>
                  emit(removed.create({ ...pending, alreadyGone: result === "alreadyGone" })),
                (message) => emit(removeFailed.create({ message, code })),
              );
            },
          })
          /** The photo disappears from the list. */
          .on(removed, {
            to: [showingPhotos, loadingPhotos],
            handler: (e, opts) => {
              const c = opts.context.get();
              // A push that arrived while the delete waited names photos this list predates.
              const next = c.reloadAgain ? loadingPhotos : showingPhotos;
              opts.context.set(
                idleContext(c, {
                  error: null,
                  photos: c.photos.filter((p) => !samePhoto(p, e.payload)),
                  heldRemoves: withoutHold(c.heldRemoves, e.payload),
                }),
              );
              return {
                state: next,
                emit: e.payload.alreadyGone
                  ? []
                  : [photoDeleted.create({ id: e.payload.id, folderId: e.payload.folderId })],
              };
            },
          })
          /** Removing failed: the photo stays and the person sees why; a pending reload still runs. */
          .on(removeFailed, {
            to: [couldNotRemovePhoto, loadingPhotos],
            handler: (e, opts) => {
              const c = opts.context.get();
              const pending = c.pendingRemove;
              const next = c.reloadAgain ? loadingPhotos : couldNotRemovePhoto;
              // A failed delete shows the photo again.
              opts.context.set(
                idleContext(c, {
                  error: e.payload.message,
                  heldRemoves: withoutHold(c.heldRemoves, pending),
                }),
              );
              return {
                state: next,
                emit: pending ? [photoNotDeleted.create({ ...pending, code: e.payload.code })] : [],
              };
            },
          });
      },
    });
  },
});

export type GalleryActor = ReturnType<typeof galleryMachine.create>;

export const galleryActor = galleryMachine.create();

export const gallery = {
  state: () => nameOf(galleryActor.snapshot()),
  load: () => galleryActor.send(load.create()),
  /** A photo was added to the album; `photo` is absent for a browser upload, which the push reloads. */
  photoAdded: (item: HeldRemove, photo?: Photo) =>
    galleryActor.send(photoAdded.create({ item, photo })),
  remove: (id: string, folderId?: string) => galleryActor.send(remove.create({ id, folderId })),
  holdRemove: (id: string, folderId?: string) =>
    galleryActor.send(holdRemove.create({ id, folderId })),
  undoRemove: (id: string, folderId?: string) =>
    galleryActor.send(undoRemove.create({ id, folderId })),
  retry: () => galleryActor.send(retry.create()),
  /** The backend pushed a photos change at `at`. */
  synced: (at: number) => galleryActor.send(synced.create({ at })),
};
