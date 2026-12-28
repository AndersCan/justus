import { Actor, event, machine, type Snapshot, state } from "@mantaq/core";
import { onOutput } from "@mantaq/sugar";
import type { Photo, PickedMedia } from "@justus/core";
import { gateway } from "../gateway";
import { galleryActor, type galleryMachine } from "./gallery-machine";

/**
 * The photo-add machine. Adding photos to albums lives here, apart from the
 * gallery, so a person can pick photos at any time: while the list reloads,
 * while photos are being added, or while a photo is deleted. One photo is
 * added at a time across all albums; the batches are worked in the order they
 * were picked.
 */

/** One photo to add: a file the native host staged (`path`, with the shared
 * copies it made, see `PickedMedia`), or a file the browser picked (encoded
 * and posted to the worklet's upload route). `untouched` and `isOriginal` go
 * into an Originals album as they are. */
export type AddSource =
  | ({ kind: "path" } & PickedMedia)
  | { kind: "file"; file: File; isOriginal?: true };

/** The name shown for a photo to add. */
export function sourceName(source: AddSource): string {
  return source.kind === "file"
    ? source.file.name
    : (source.name ?? source.path.split("/").pop() ?? "");
}

/** Where the photos were picked from. */
export type AddVia = "library" | "camera" | "shared";

/** A photo that did not go in. */
export interface FailedPhoto {
  source: AddSource;
  message: string;
  /** What the backend refused it with. */
  code?: string;
}

/** Progress of the add batch for one album. Photos are added one at a time;
 * one that fails is recorded and the rest carry on. `duplicates` are photos the
 * album already held (the backend dedupes by content). `total` is `done`, plus
 * the one in flight, plus `waiting`. `vias` lists each way photos came in, once,
 * in the order they came. */
export type AddBatch = {
  folderId?: string;
  vias: AddVia[];
  total: number;
  done: number;
  added: number;
  duplicates: number;
  failed: FailedPhoto[];
  /** Added, but of a kind Justus cannot show. Unset while there are none. */
  unopened?: number;
  /** Ids this batch has added, to tell the same photo picked twice. */
  addedIds: string[];
  /** Picked, not begun; next one first. */
  waiting: AddSource[];
  /** The one being added now. */
  current?: AddSource;
  /** Until every photo has been tried, or Stop. */
  running: boolean;
  stopped: boolean;
};

export type PhotoAddContext = { batches: AddBatch[] };

/** What the machine calls on the worklet. */
export type PhotoAddPort = Pick<
  typeof gateway,
  "upload" | "add" | "uploadOriginal" | "addOriginal"
>;

export type PhotoAddOptions = {
  gateway?: PhotoAddPort;
  /** The photos the gallery holds now. Read before each add call starts, so a
   * photo that appears while its add runs is not taken for a duplicate. */
  photosNow?: () => readonly Photo[];
};

/** The outcome of one add call, read before the machine sees it. */
type PhotoOutcome =
  | {
      ok: true;
      item: { id: string; folderId?: string };
      photo?: Photo;
      duplicate: boolean;
    }
  | { ok: false; message: string; code?: string };

/** Options of `addOne`. */
type AddOneOptions = { source: AddSource; folderId?: string };

/** Options of `freshBatch`. */
type FreshBatchOptions = { folderId?: string; vias: AddVia[]; waiting: AddSource[] };

/** Options of `tryAdd`. */
type TryAddOptions = {
  source: AddSource;
  folderId?: string;
  /** The photos the phone showed before this add began. */
  before: readonly Photo[];
};

/** No photo is being added and no batch waits. */
const noPhotosToAdd = state("noPhotosToAdd")();
/** One photo is being added: the `current` of one batch. The others wait for their turn. */
const addingPhotos = state("addingPhotos")();

/** Adds photos to an album. The last picked goes first, as it always did. */
const addMany = event("ADD_MANY")<{ sources: AddSource[]; folderId?: string; via: AddVia }>();
/** The person stops the add to an album: nothing more starts. */
const stop = event("STOP")<{ folderId?: string }>();
/** The person retries the photos that failed in an album. */
const retryFailed = event("RETRY_FAILED")<{ folderId?: string }>();
/** The person closes the summary of an album's add. */
const dismiss = event("DISMISS")<{ folderId?: string }>();
/** The photo in flight is in the album; `duplicate` when the album had it already. */
const photoWentIn = event("PHOTO_WENT_IN")<{
  folderId?: string;
  item: { id: string; folderId?: string };
  photo?: Photo;
  duplicate: boolean;
}>();
/** The photo in flight did not go in. */
const photoFailed = event("PHOTO_FAILED")<{
  folderId?: string;
  source: AddSource;
  message: string;
  code?: string;
}>();
/** A photo was added, or was already in the album. The gallery shows it. */
export const photoAdded = event("PHOTO_ADDED")<{
  item: { id: string; folderId?: string };
  photo?: Photo;
}>();
/** A batch ended: every photo was tried, or the add was stopped. */
export const batchEnded = event("BATCH_ENDED")<{ batch: AddBatch }>();

/** The batch for an album, or undefined. */
export function batchOf(
  snapshot: Snapshot<PhotoAddContext>,
  folderId: string | undefined,
): AddBatch | undefined {
  return snapshot.context.batches.find((b) => b.folderId === folderId);
}

/** Starts the next waiting photo, across albums in picked order. */
function withNextStarted(batches: AddBatch[]): AddBatch[] {
  const next = batches.find((batch) => batch.waiting.length > 0);
  return batches.map((batch) =>
    batch === next
      ? { ...batch, current: batch.waiting[0], waiting: batch.waiting.slice(1) }
      : batch,
  );
}

function isAnyCurrent(batches: AddBatch[]): boolean {
  return batches.some(({ current }) => current !== undefined);
}

interface PhotoTriedOptions {
  folderId: string | undefined;
  /** What this photo changes in its batch's count. */
  change(batch: AddBatch): Partial<AddBatch>;
}

/** The photo in flight has been tried: it is counted and the next one starts. `ended` has its batch if that was the last. */
function withPhotoTried(
  batches: AddBatch[],
  options: PhotoTriedOptions,
): { batches: AddBatch[]; ended: AddBatch[] } {
  const batch = batches.find(({ folderId }) => folderId === options.folderId);
  if (!batch) return { batches, ended: [] };
  const after: AddBatch = {
    ...batch,
    ...options.change(batch),
    current: undefined,
    done: batch.done + 1,
    running: batch.waiting.length > 0,
  };
  return {
    batches: withNextStarted(batches.map((other) => (other === batch ? after : other))),
    ended: after.running ? [] : [after],
  };
}

/** Whether any album's batch is running. */
export function isAdding(snapshot: Snapshot<PhotoAddContext>): boolean {
  return snapshot.context.batches.some((b) => b.running);
}

/** A batch of photos to add, next one first. */
function freshBatch(options: FreshBatchOptions): AddBatch {
  return {
    folderId: options.folderId,
    vias: options.vias,
    total: options.waiting.length,
    done: 0,
    added: 0,
    duplicates: 0,
    failed: [],
    waiting: options.waiting,
    addedIds: [],
    running: true,
    stopped: false,
  };
}

/** Whether the value is a photo the worklet answered with. */
function isPhoto(value: unknown): value is Photo {
  return (
    typeof value === "object" && value !== null && "id" in value && typeof value.id === "string"
  );
}

function codeOf(error: unknown): string | undefined {
  const hasCode = typeof error === "object" && error !== null && "code" in error;
  return hasCode && typeof error.code === "string" ? error.code : undefined;
}

/** What a worklet call for one photo came back with. */
interface AddAnswer {
  error: unknown;
  photo: unknown;
  /** The album had the file already. */
  wasHere?: boolean;
}

/** Adds one photo as it is to an Originals album, which is always named. */
async function addOneOriginal(port: PhotoAddPort, options: AddOneOptions): Promise<AddAnswer> {
  const { source, folderId } = options;
  if (folderId === undefined) return { error: new Error("no album"), photo: undefined };
  if (source.kind === "file") {
    const [error, added] = await port.uploadOriginal(source.file, folderId);
    return { error, photo: added?.photo, wasHere: added?.wasHere };
  }
  const { path, name, thumb, takenAt } = source;
  const [error, added] = await port.addOriginal({ path, folderId, name, thumb, takenAt });
  return { error, photo: added?.photo, wasHere: added?.wasHere };
}

/** Adds one photo. A browser upload answers with only an id; the push it
 * triggers brings the full photo in on the reload after the batch. */
async function addOne(port: PhotoAddPort, options: AddOneOptions): Promise<AddAnswer> {
  const { source, folderId } = options;
  if (source.kind === "file" && source.file.size === 0) {
    const code = "justus.photos/original-not-a-photo";
    return { error: Object.assign(new Error("empty"), { code }), photo: undefined };
  }
  const isOriginal = source.kind === "file" ? source.isOriginal : source.untouched;
  if (isOriginal) return addOneOriginal(port, options);
  if (source.kind === "file") {
    const [error, photo] = await port.upload(source.file, folderId);
    return { error, photo };
  }
  const { path, name, thumb, original, takenAt } = source;
  const extras = Object.fromEntries(
    Object.entries({ thumb, original, takenAt }).filter(([, v]) => v !== undefined),
  );
  const [error, photo] = await port.add(path, name, folderId, extras);
  return { error, photo };
}

/** Calls the worklet for one photo and reads the answer. A transport failure
 * or a reply with no photo is a failed photo, never a rejection. A photo is a
 * duplicate if the album held it before the call. */
async function tryAdd(port: PhotoAddPort, options: TryAddOptions): Promise<PhotoOutcome> {
  const { source, folderId, before } = options;
  const answer = await addOne(port, { source, folderId }).catch(
    (e: unknown): AddAnswer => ({ error: e, photo: undefined }),
  );
  const { error: err, photo: value } = answer;
  if (err) {
    const code = codeOf(err);
    const message = err instanceof Error ? err.message : "unknown error";
    return { ok: false, message, ...(code === undefined ? {} : { code }) };
  }
  if (!isPhoto(value)) return { ok: false, message: "add returned no photo" };
  const photoRef = { id: value.id, folderId: value.folderId ?? folderId };
  const duplicate =
    answer.wasHere === true ||
    before.some((p) => p.id === photoRef.id && p.folderId === photoRef.folderId);
  // A path add and an original answer with the photo; an upload of a copy with its id only.
  return source.kind === "path" || source.isOriginal
    ? { ok: true, item: photoRef, photo: value, duplicate }
    : { ok: true, item: photoRef, duplicate };
}

/** The photo add machine (a mantaq actor). Its context holds one batch per
 * album, in the order they were picked. */
export const photoAddMachine = machine("photoAdd", {
  create: (options: PhotoAddOptions) => {
    const port: PhotoAddPort = options.gateway ?? gateway;
    const photosNow = options.photosNow ?? (() => []);
    return Actor({
      inputs: [addMany, stop, retryFailed, dismiss],
      internal: [photoWentIn, photoFailed],
      outputs: [photoAdded, batchEnded],
      states: [noPhotosToAdd, addingPhotos],
      initial: noPhotosToAdd,
      context: { batches: [] } as PhotoAddContext,
      setup: (m) => {
        for (const at of [noPhotosToAdd, addingPhotos]) {
          m.state(at)
            /** Photos picked for an album: they join its running batch, or start a new one. One photo at a time, the last picked first. */
            .on(addMany, {
              to: [addingPhotos],
              handler: (e, opts) => {
                const { sources, folderId, via } = e.payload;
                if (sources.length === 0) return {};
                const c = opts.context.get();
                const ordered = [...sources].reverse();
                const existing = c.batches.find((b) => b.folderId === folderId);
                let batches: AddBatch[];
                if (existing?.running === true) {
                  batches = c.batches.map((b) =>
                    b === existing
                      ? {
                          ...b,
                          vias: b.vias.includes(via) ? b.vias : [...b.vias, via],
                          waiting: [...b.waiting, ...ordered],
                          total: b.total + ordered.length,
                          stopped: false,
                        }
                      : b,
                  );
                } else {
                  batches = [
                    ...c.batches.filter((b) => b !== existing),
                    freshBatch({ folderId, vias: [via], waiting: ordered }),
                  ];
                }
                opts.context.set({
                  batches: at === noPhotosToAdd ? withNextStarted(batches) : batches,
                });
                return at === noPhotosToAdd ? { state: addingPhotos } : {};
              },
            })
            /** Retry the photos that failed in an album that is not running: they wait again in a fresh batch. */
            .on(retryFailed, {
              to: [addingPhotos],
              handler: (e, opts) => {
                const c = opts.context.get();
                const old = c.batches.find((b) => b.folderId === e.payload.folderId);
                if (!old || old.running || old.failed.length === 0) return {};
                const fresh = freshBatch({
                  folderId: old.folderId,
                  // The shared copies were answered for when the batch ended.
                  vias: old.vias.map((via) => (via === "shared" ? "library" : via)),
                  // Kept in picked order; the last picked goes first.
                  waiting: old.failed.map((f) => f.source).reverse(),
                });
                const batches = [...c.batches.filter((b) => b !== old), fresh];
                opts.context.set({
                  batches: at === noPhotosToAdd ? withNextStarted(batches) : batches,
                });
                return at === noPhotosToAdd ? { state: addingPhotos } : {};
              },
            });
        }
        m.any()
          /** Stop an album's add: nothing more starts, the photo in flight finishes, and the picks not begun are dropped. */
          .on(stop, {
            handler: (e, opts) => {
              const c = opts.context.get();
              const batch = c.batches.find((b) => b.folderId === e.payload.folderId);
              if (!batch || !batch.running || batch.stopped) return {};
              const next: AddBatch = {
                ...batch,
                waiting: [],
                stopped: true,
                total: batch.done + (batch.current ? 1 : 0),
                running: batch.current !== undefined,
              };
              opts.context.set({ batches: c.batches.map((b) => (b === batch ? next : b)) });
              return next.running ? {} : { emit: [batchEnded.create({ batch: next })] };
            },
          })
          /** The summary of a finished batch can be closed; a running one stays. */
          .on(dismiss, {
            handler: (e, opts) => {
              const c = opts.context.get();
              opts.context.set({
                batches: c.batches.filter(
                  (b) => !(b.folderId === e.payload.folderId && !b.running),
                ),
              });
              return {};
            },
          });
        m.state(addingPhotos)
          /** The current photo goes to the album. Every photo enters this state anew, so one goes at a time. */
          .effect({
            name: "addingPhoto",
            sends: [photoWentIn, photoFailed],
            fn: ({ signal, emit, context }) => {
              const batch = context.get().batches.find(({ current }) => current !== undefined);
              const source = batch?.current;
              if (!source) return;
              const { folderId } = batch;
              return tryAdd(port, { source, folderId, before: photosNow() }).then((result) => {
                if (signal.aborted) return;
                if (result.ok) {
                  const { item, photo, duplicate } = result;
                  emit(photoWentIn.create({ folderId, item, photo, duplicate }));
                } else {
                  const { message, code } = result;
                  emit(
                    photoFailed.create({ folderId, source, message, ...(code ? { code } : {}) }),
                  );
                }
              });
            },
          })
          /** A photo is in the album: it is counted, and the next one starts. A batch ends when none of its photos wait. */
          .on(photoWentIn, {
            to: [addingPhotos, noPhotosToAdd],
            handler: (e, opts) => {
              const { folderId, item, photo, duplicate } = e.payload;
              const { batches, ended } = withPhotoTried(opts.context.get().batches, {
                folderId,
                change: (batch) => {
                  const isNew = !duplicate && !batch.addedIds.includes(item.id);
                  const isUnopened = isNew && photo?.originalState === "cannotOpen";
                  return {
                    added: batch.added + (isNew ? 1 : 0),
                    duplicates: batch.duplicates + (isNew ? 0 : 1),
                    addedIds: [...batch.addedIds, item.id],
                    ...(isUnopened ? { unopened: (batch.unopened ?? 0) + 1 } : {}),
                  };
                },
              });
              opts.context.set({ batches });
              return {
                state: isAnyCurrent(batches) ? addingPhotos : noPhotosToAdd,
                emit: [
                  photoAdded.create({ item, photo }),
                  ...ended.map((batch) => batchEnded.create({ batch })),
                ],
              };
            },
          })
          /** A photo did not go in: it is kept for retry, and the next one starts. */
          .on(photoFailed, {
            to: [addingPhotos, noPhotosToAdd],
            handler: (e, opts) => {
              const { folderId, ...failure } = e.payload;
              const { batches, ended } = withPhotoTried(opts.context.get().batches, {
                folderId,
                change: (batch) => ({ failed: [failure, ...batch.failed] }),
              });
              opts.context.set({ batches });
              return {
                state: isAnyCurrent(batches) ? addingPhotos : noPhotosToAdd,
                emit: ended.map((batch) => batchEnded.create({ batch })),
              };
            },
          });
      },
    });
  },
});

export type PhotoAddActor = ReturnType<typeof photoAddMachine.create>;

export const photoAddActor = photoAddMachine.create({
  photosNow: () => galleryActor.snapshot().context.photos,
});

type GalleryActor = ReturnType<typeof galleryMachine.create>;

/** Every added photo goes to the gallery, which shows it. Call once, at start. */
export function wirePhotoAddToGallery(photoAdder: PhotoAddActor, gallery: GalleryActor): void {
  onOutput(photoAdder, (e) => {
    if (photoAdded.is(e)) gallery.send({ type: "PHOTO_ADDED", payload: e.payload });
  });
}

/** The photo add machine, as calls the screens make. */
export const photoAdd = {
  /** Picks photos for an album: they join its batch, or start one. */
  addMany: (sources: AddSource[], folderId: string | undefined, via: AddVia) =>
    photoAddActor.send(addMany.create({ sources, folderId, via })),
  stop: (folderId?: string) => photoAddActor.send(stop.create({ folderId })),
  retryFailed: (folderId?: string) => photoAddActor.send(retryFailed.create({ folderId })),
  dismiss: (folderId?: string) => photoAddActor.send(dismiss.create({ folderId })),
};
