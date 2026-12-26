import { Actor, event, state, type Snapshot, machine } from "@mantaq/core";
import type { Photo, PickedMedia, SyncStatus } from "@justus/core";
import { gateway } from "../gateway";
import { fatalErrorOf, runInvoke, stateNameOf } from "./actor-utils";

/**
 * The gallery state machine. All gallery state lives here (a mantaq actor);
 * its context holds the in-flight add batch / remove id the effects read. The shell
 * (gateway) performs plugin invokes; this actor owns the flow. Every invoke
 * is wrapped so a transport failure surfaces as a modeled failure event —
 * never an unhandled rejection (which would wedge the machine in `busy`).
 */

export const GALLERY_STATES = [
  "photosNotLoaded",
  "loadingPhotos",
  "showingPhotos",
  "couldNotLoadPhotos",
  "addingPhotos",
  "removingPhoto",
  "couldNotRemovePhoto",
] as const;

/** One photo to add: a file the native host staged (`path`, with the shared
 * copies it made, see `PickedMedia`), or a file the browser picked (encoded
 * and posted to the worklet's upload route). */
export type AddSource = ({ kind: "path" } & PickedMedia) | { kind: "file"; file: File };

export const sourceName = (source: AddSource): string =>
  source.kind === "file" ? source.file.name : (source.name ?? source.path.split("/").pop() ?? "");

/** Progress of the current (or last) add batch. Photos are added one at a
 * time; one that fails is recorded and the rest carry on. `duplicates` are
 * photos the album already held (the backend dedupes by content). */
export type AddBatch = {
  folderId?: string;
  total: number;
  done: number;
  added: number;
  duplicates: number;
  failed: { source: AddSource; message: string }[];
  running: boolean;
};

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
 * `busy` is exactly "an add or remove is in flight"; `role` comes from the
 * sync status passed in, so the empty state can be reader-aware. */
export function galleryViewModel(s: Snapshot<GalleryContext>, status: SyncStatus | null) {
  const state = nameOf(s);
  const fatal = fatalErrorOf(s);
  return {
    state,
    busy: state === "addingPhotos" || state === "removingPhoto",
    /** The photos are shown and nothing is in flight: fine, or the last remove failed. */
    settled: state === "showingPhotos" || state === "couldNotRemovePhoto",
    /** Photos can be picked: settled, or a reload is in flight; photos picked during a reload are queued. */
    canAdd:
      state === "showingPhotos" || state === "couldNotRemovePhoto" || state === "loadingPhotos",
    // A failed delete is told by the full view; the reason stays in context.
    error: state === "couldNotRemovePhoto" ? null : (fatal?.message ?? s.context.error),
    fatal: fatal !== null,
    // A held delete is hidden here; held-removes.ts keeps it across a reload.
    photos: shownPhotos(s.context),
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
/** Photos are being added to the album one by one with progress. */
const addingPhotos = state("addingPhotos")();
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
/** The person picks photos to add to an album. */
const addMany = event("ADD_MANY")<{ sources: AddSource[]; folderId?: string }>();
/** One photo finished adding, or was already in the album. */
const itemAdded = event("ITEM_ADDED")<{
  item: HeldRemove;
  photo: Photo | null;
  duplicate: boolean;
}>();
/** One photo could not be added. */
const itemFailed = event("ITEM_FAILED")<{ source: AddSource; message: string }>();
/** Every picked photo has been tried. */
const batchDone = event("BATCH_DONE")();
/** The person retries the photos that failed to add. */
const retryFailed = event("RETRY_FAILED")();
/** The person closes the add summary. */
const dismissBatch = event("DISMISS_BATCH")();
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
/** This phone's delete failed; the viewer says so. */
export const photoNotDeleted = event("PHOTO_NOT_DELETED")<{ id: string; folderId?: string }>();
/** The photo could not be removed. */
const removeFailed = event("REMOVE_FAILED")<{ message: string }>();
/** The person taps Try again after an error. */
const retry = event("RETRY")();
/** The backend pushed a photos change; `at` is when (ms since epoch). */
const synced = event("SYNCED")<{ at: number }>();

type HeldRemove = { id: string; folderId?: string };

type GalleryContext = {
  pendingAdd: { sources: AddSource[]; folderId?: string } | null;
  pendingRemove: HeldRemove | null;
  /** Photos deleted in an Undo window: hidden from the list, not yet sent to the album. */
  heldRemoves: HeldRemove[];
  /** A `photos.changed` push arrived mid-batch or mid-load: reload once the
   * batch or the in-flight list ends, so nothing is missed. */
  reloadAfterAdd: boolean;
  photos: Photo[];
  batch: AddBatch | null;
  error: string | null;
  /** When the last `photos.changed` push arrived — feeds the "last synced" hint. */
  lastSyncAt: number | undefined;
};
type GalleryPort = Pick<typeof gateway, "list" | "upload" | "add" | "remove">;

/** The held list without this photo: its delete is sent, failed, or taken back. */
const withoutHold = (held: HeldRemove[], photo: HeldRemove | null): HeldRemove[] =>
  photo ? held.filter((h) => !samePhoto(h, photo)) : held;

/** The photo stays: its delete is no longer held, nor waiting for the list or an add to end. */
function withDeleteTakenBack(context: GalleryContext, photo: HeldRemove): GalleryContext {
  const { heldRemoves, pendingRemove } = context;
  return {
    ...context,
    heldRemoves: withoutHold(heldRemoves, photo),
    pendingRemove: pendingRemove && samePhoto(pendingRemove, photo) ? null : pendingRemove,
  };
}

/** Photos picked while a delete ran, kept to be added after it. */
function queuedAdd(context: GalleryContext): Partial<GalleryContext> {
  const { pendingAdd, reloadAfterAdd } = context;
  return pendingAdd ? { pendingAdd, reloadAfterAdd } : {};
}

/** Back to idle: the pending work is cleared, the photos, the add summary and the error stay. */
const idleContext = (c: GalleryContext, change: Partial<GalleryContext> = {}): GalleryContext => ({
  pendingAdd: null,
  pendingRemove: null,
  heldRemoves: c.heldRemoves,
  reloadAfterAdd: false,
  photos: c.photos,
  batch: c.batch,
  error: c.error,
  lastSyncAt: c.lastSyncAt,
  ...change,
});

/** Adds one photo. A browser upload answers with only an id; the push it
 * triggers brings the full photo in on the reload after the batch. */
function addOne(
  port: GalleryPort,
  source: AddSource,
  folderId?: string,
): Promise<[unknown, unknown]> {
  if (source.kind === "file") return port.upload(source.file, folderId);
  const { path, name, thumb, original, takenAt } = source;
  const extras = Object.fromEntries(
    Object.entries({ thumb, original, takenAt }).filter(([, v]) => v !== undefined),
  );
  return port.add(path, name, folderId, extras);
}

/** The gallery runs through `gateway` so tests and the flow inspector can drive it. */
export const galleryMachine = machine("gallery", {
  create: (options: { gateway?: GalleryPort }) => {
    const port = options.gateway ?? gateway;
    return Actor({
      inputs: [
        load,
        addMany,
        remove,
        holdRemove,
        undoRemove,
        retry,
        retryFailed,
        dismissBatch,
        synced,
      ],
      internal: [loaded, loadFailed, itemAdded, itemFailed, batchDone, removed, removeFailed],
      outputs: [photoDeleted, photoNotDeleted],
      states: [
        photosNotLoaded,
        loadingPhotos,
        showingPhotos,
        couldNotLoadPhotos,
        addingPhotos,
        removingPhoto,
        couldNotRemovePhoto,
      ],
      initial: photosNotLoaded,
      context: idleContext({
        photos: [],
        batch: null,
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
          /** The photos are shown; photos picked while loading start adding now, and another sync during the load triggers one more reload. */
          .on(loaded, {
            to: [loadingPhotos, showingPhotos, addingPhotos, removingPhoto],
            handler: (e, opts) => {
              const c = opts.context.get();
              // A delete confirmed while the list was loading starts now, on the list that just landed.
              if (c.pendingRemove && !c.pendingAdd) {
                opts.context.set({ ...c, photos: e.payload.photos, error: null });
                return { state: removingPhoto };
              }
              // Photos picked while the list was loading start adding now.
              if (c.pendingAdd) {
                opts.context.set({ ...c, photos: e.payload.photos, error: null });
                return { state: addingPhotos };
              }
              // A push during the load may name photos this list predates.
              opts.context.set(idleContext(c, { photos: e.payload.photos, error: null }));
              return { state: c.reloadAfterAdd ? loadingPhotos : showingPhotos };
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
          /** Loading failed and an error is shown; photos already picked still start adding. */
          .on(loadFailed, {
            to: [couldNotLoadPhotos, addingPhotos, couldNotRemovePhoto],
            handler: (e, opts) => {
              const c = opts.context.get();
              if (c.pendingAdd) {
                opts.context.set({ ...c, error: e.payload.message });
                return { state: addingPhotos };
              }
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

        const queueBatch = (
          sources: AddSource[],
          folderId: string | undefined,
          opts: { context: { get(): GalleryContext; set(c: GalleryContext): void } },
          change: Partial<GalleryContext> = {},
        ) => {
          opts.context.set(
            idleContext(opts.context.get(), {
              ...change,
              batch: {
                folderId,
                total: sources.length,
                done: 0,
                added: 0,
                duplicates: 0,
                failed: [],
                running: true,
              },
              pendingAdd: { sources, folderId },
            }),
          );
        };
        const startBatch = (
          sources: AddSource[],
          folderId: string | undefined,
          opts: { context: { get(): GalleryContext; set(c: GalleryContext): void } },
        ) => {
          queueBatch(sources, folderId, opts, { error: null });
          return { state: addingPhotos };
        };
        for (const at of [showingPhotos, couldNotRemovePhoto]) {
          m.state(at)
            /** The person adds photos and sees progress through the batch. */
            .on(addMany, {
              to: [addingPhotos],
              handler: (e, opts) => startBatch(e.payload.sources, e.payload.folderId, opts),
            });
        }
        // A `photos.changed` push reloads the list often (every sync). Photos
        // picked meanwhile must not be dropped: queue them, shown as adding, and
        // start once the list is in. The same goes for a delete that runs.
        for (const at of [photosNotLoaded, loadingPhotos, removingPhoto]) {
          m.state(at)
            /** Photos picked while the list is loading or a photo is being removed are queued and start after it. */
            .on(addMany, {
              handler: (e, opts) => {
                const { pendingAdd, pendingRemove, reloadAfterAdd } = opts.context.get();
                if (pendingAdd) return {};
                queueBatch(e.payload.sources, e.payload.folderId, opts, {
                  pendingRemove,
                  reloadAfterAdd,
                });
                return {};
              },
            });
        }
        for (const at of [showingPhotos, couldNotRemovePhoto]) {
          m.state(at)
            /** Retrying adds only the photos that failed earlier, if none are still being added. */
            .on(retryFailed, {
              handler: (_e, opts) => {
                const last = opts.context.get().batch;
                if (!last || last.running || last.failed.length === 0) return {};
                return startBatch(
                  last.failed.map((f) => f.source),
                  last.folderId,
                  opts,
                );
              },
            });
        }
        // A finished batch can be dismissed whatever the gallery is doing (an
        // upload batch ends in a reload); only the running one stays.
        for (const at of [
          photosNotLoaded,
          loadingPhotos,
          showingPhotos,
          couldNotLoadPhotos,
          removingPhoto,
          couldNotRemovePhoto,
        ]) {
          m.state(at)
            /** The add summary can be closed at any time, unless photos are still being added. */
            .on(dismissBatch, {
              handler: (_e, opts) => {
                const c = opts.context.get();
                if (!c.batch?.running) opts.context.set({ ...c, batch: null });
                return {};
              },
            });
        }
        m.state(addingPhotos)
          // One photo at a time: the worklet writes each to the album's drive in
          // turn, and the progress count stays honest. The last picked is added
          // first, so the first picked is the newest and shows on top on every phone.
          /** Each picked photo is added in turn, and the progress count goes up after each. */
          .effect({
            name: "addingPhotos",
            sends: [itemAdded, itemFailed, batchDone],
            fn: ({ signal, emit, context }) => {
              const batch = context.get().pendingAdd;
              if (!batch || batch.sources.length === 0) {
                emit(batchDone.create());
                return;
              }
              // Ids already in the album, to tell a deduped re-add from a new photo.
              const key = (id: string, folderId?: string) => `${folderId ?? ""}/${id}`;
              const held = new Set(context.get().photos.map((p) => key(p.id, p.folderId)));
              return (async () => {
                for (const source of [...batch.sources].reverse()) {
                  if (signal.aborted) return;
                  await runInvoke(
                    signal,
                    () => addOne(port, source, batch.folderId),
                    (result) => {
                      const r = result as Partial<Photo> | null;
                      if (!r?.id) {
                        emit(itemFailed.create({ source, message: "add returned no photo" }));
                        return;
                      }
                      const item = { id: r.id, folderId: r.folderId ?? batch.folderId };
                      const id = key(item.id, item.folderId);
                      const duplicate = held.has(id);
                      held.add(id);
                      // A path add answers with the photo; an upload with its id only.
                      const photo = source.kind === "path" ? (r as Photo) : null;
                      emit(itemAdded.create({ item, photo, duplicate }));
                    },
                    (message) => emit(itemFailed.create({ source, message })),
                  );
                }
                if (!signal.aborted) emit(batchDone.create());
              })();
            },
          });
        const tally = (
          opts: { context: { get(): GalleryContext; set(c: GalleryContext): void } },
          change: (b: AddBatch) => Partial<AddBatch>,
          photos?: (current: Photo[]) => Photo[],
        ) => {
          const c = opts.context.get();
          opts.context.set({
            ...c,
            photos: photos ? photos(c.photos) : c.photos,
            batch: c.batch ? { ...c.batch, done: c.batch.done + 1, ...change(c.batch) } : c.batch,
          });
        };
        m.state(addingPhotos)
          /** A photo is added to the top of the list (the last picked first), or counted as already in the album; a delete of it that is not sent yet is taken back. */
          .on(itemAdded, {
            handler: (e, opts) => {
              const { item, photo, duplicate } = e.payload;
              opts.context.set(withDeleteTakenBack(opts.context.get(), item));
              tally(
                opts,
                (b) => (duplicate ? { duplicates: b.duplicates + 1 } : { added: b.added + 1 }),
                photo
                  ? (current) => [photo, ...current.filter((p) => !samePhoto(p, photo))]
                  : undefined,
              );
              return {};
            },
          })
          /** A photo failed to add: it is kept in the summary for retry, in picked order, and the rest carry on. */
          .on(itemFailed, {
            handler: (e, opts) => {
              tally(opts, (b) => ({ failed: [e.payload, ...b.failed] }));
              return {};
            },
          })
          /** The album synced while photos are adding: the photos reload when adding ends. */
          .on(load, {
            handler: (_e, opts) => {
              opts.context.set({ ...opts.context.get(), reloadAfterAdd: true });
              return {};
            },
          })
          /** Adding ended: the summary shows the result and the photos reload if uploads or syncs need it. */
          .on(batchDone, {
            to: [loadingPhotos, showingPhotos, removingPhoto],
            handler: (_e, opts) => {
              const c = opts.context.get();
              // Uploads come back as bare ids: reload for the full photos.
              const uploaded = c.pendingAdd?.sources.some((s) => s.kind === "file") ?? false;
              // A delete that waited next to the add runs now; the reload follows it.
              if (c.pendingRemove) {
                opts.context.set({
                  ...idleContext(c, { batch: c.batch ? { ...c.batch, running: false } : null }),
                  pendingRemove: c.pendingRemove,
                  reloadAfterAdd: c.reloadAfterAdd || uploaded,
                });
                return { state: removingPhoto };
              }
              opts.context.set(
                idleContext(c, { batch: c.batch ? { ...c.batch, running: false } : null }),
              );
              return { state: c.reloadAfterAdd || uploaded ? loadingPhotos : showingPhotos };
            },
          });
        for (const at of [loadingPhotos, removingPhoto]) {
          m.state(at)
            /** The album synced while loading or while a delete waits: the photos reload once more afterwards. */
            .on(load, {
              handler: (_e, opts) => {
                opts.context.set({ ...opts.context.get(), reloadAfterAdd: true });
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
              return runInvoke(
                signal,
                // Already deleted still drops the photo but says nothing: the backend gives the same answer when it cannot find the photo.
                // A role race is restored by the next reload.
                () =>
                  port
                    .remove(pending.id, pending.folderId)
                    .then(([error, result]) =>
                      codeOf(error) === PHOTO_GONE_CODE ? [null, "alreadyGone"] : [error, result],
                    ),
                (result) =>
                  emit(removed.create({ ...pending, alreadyGone: result === "alreadyGone" })),
                (message) => emit(removeFailed.create({ message })),
              );
            },
          })
          /** The photo disappears from the list; photos picked meanwhile start adding now. */
          .on(removed, {
            to: [showingPhotos, loadingPhotos, addingPhotos],
            handler: (e, opts) => {
              const c = opts.context.get();
              // A push that arrived while the delete waited names photos this list predates.
              const next = c.reloadAfterAdd ? loadingPhotos : showingPhotos;
              opts.context.set(
                idleContext(c, {
                  ...queuedAdd(c),
                  error: null,
                  photos: c.photos.filter((p) => !samePhoto(p, e.payload)),
                  heldRemoves: withoutHold(c.heldRemoves, e.payload),
                }),
              );
              return {
                state: c.pendingAdd ? addingPhotos : next,
                emit: e.payload.alreadyGone
                  ? []
                  : [photoDeleted.create({ id: e.payload.id, folderId: e.payload.folderId })],
              };
            },
          })
          /** Removing failed: the photo stays and the person sees why; a pending reload still runs, and photos picked meanwhile start adding now. */
          .on(removeFailed, {
            to: [couldNotRemovePhoto, loadingPhotos, addingPhotos],
            handler: (e, opts) => {
              const c = opts.context.get();
              const pending = c.pendingRemove;
              const next = c.reloadAfterAdd ? loadingPhotos : couldNotRemovePhoto;
              // A failed delete shows the photo again.
              opts.context.set(
                idleContext(c, {
                  ...queuedAdd(c),
                  error: e.payload.message,
                  heldRemoves: withoutHold(c.heldRemoves, pending),
                }),
              );
              return {
                state: c.pendingAdd ? addingPhotos : next,
                emit: pending ? [photoNotDeleted.create({ ...pending })] : [],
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
  add: (path: string, name?: string, folderId?: string) =>
    galleryActor.send(addMany.create({ sources: [{ kind: "path", path, name }], folderId })),
  /** Adds photos to one album, in order, with progress in `context.batch`. */
  addMany: (sources: AddSource[], folderId?: string) =>
    galleryActor.send(addMany.create({ sources, folderId })),
  retryFailed: () => galleryActor.send(retryFailed.create()),
  dismissBatch: () => galleryActor.send(dismissBatch.create()),
  remove: (id: string, folderId?: string) => galleryActor.send(remove.create({ id, folderId })),
  holdRemove: (id: string, folderId?: string) =>
    galleryActor.send(holdRemove.create({ id, folderId })),
  undoRemove: (id: string, folderId?: string) =>
    galleryActor.send(undoRemove.create({ id, folderId })),
  retry: () => galleryActor.send(retry.create()),
  /** The backend pushed a photos change at `at`. */
  synced: (at: number) => galleryActor.send(synced.create({ at })),
};
