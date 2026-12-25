import { Actor, event, machine, state, type Snapshot } from "@mantaq/core";
import type { SeenRecord } from "@justus/core";
import { gateway } from "../gateway";
import { runInvoke } from "./actor-utils";

/**
 * What this phone has looked at, kept in a file the phone owns. A photo is new
 * when its album was listed before, the photo was not in the album when its
 * page was last opened or looked at on that page since, and it is not the
 * person's own. Opening an album saves its photos as known; the marks stay
 * until the person leaves the page. Looking at photos elsewhere, such as
 * Photos > All, marks nothing.
 */

export type SeenPort = Pick<typeof gateway.seen, "read" | "write">;

export type SeenContext = {
  lastAlbum?: string;
  known: Record<string, string[]>;
  knownAtVisitStart: Record<string, string[]>;
  /** Until the phone's seen file is read, and when it cannot be, nothing is marked and nothing is written. */
  status: "reading" | "ready" | "unreadable";
  /** Albums whose first list came before the lists settled. They take the photos they lack until a settled list comes. Not saved. */
  starting: string[];
};

/** The record is in memory; every change is saved to the phone. */
const holdingSeen = state("holdingSeen")();

/** Options for a list of albums: `settled` is false while the gallery or folders are still loading. */
export interface AlbumsListedOptions {
  settled: boolean;
}

/** Albums were listed with their photos. */
const albumsListed = event("ALBUMS_LISTED")<
  {
    albums: { albumId: string; photoIds: string[] }[];
  } & AlbumsListedOptions
>();
/** The album's photo page opened with these photos in it. */
const albumOpened = event("ALBUM_OPENED")<{ albumId: string; photoIds: string[] }>();
/** Photos stayed on screen long enough on an album page to count as looked at. */
const photosLooked = event("PHOTOS_LOOKED")<{ photos: { albumId: string; photoId: string }[] }>();
/** The person left the page; what they looked at stops being new. */
const visitEnded = event("VISIT_ENDED")();
/** The saved record was read from the phone. */
const seenRead = event("SEEN_READ")<{ seen: SeenRecord }>();
/** The saved record could not be read. */
const seenReadFailed = event("SEEN_READ_FAILED")<{ message: string }>();

const initialContext: SeenContext = {
  known: {},
  knownAtVisitStart: {},
  status: "reading",
  starting: [],
};

/** The port is injected so tests can drive the machine. */
export const seenMachine = machine("seen", {
  create: (options: { port?: SeenPort }) => {
    const { port = gateway.seen } = options;

    /** Saves the whole record; a failure is logged and the next change writes it again. */
    const save = (ctx: SeenContext) => {
      const record: SeenRecord = { version: 1, known: ctx.known };
      if (ctx.lastAlbum !== undefined) record.lastAlbum = ctx.lastAlbum;
      port.write(record).then(
        ([err]) => {
          if (err) console.error("seen: could not save", err);
        },
        (e) => console.error("seen: could not save", e),
      );
    };

    return Actor({
      inputs: [albumsListed, albumOpened, photosLooked, visitEnded],
      internal: [seenRead, seenReadFailed],
      outputs: [],
      states: [holdingSeen],
      initial: holdingSeen,
      context: initialContext,
      setup: (m) => {
        m.state(holdingSeen)
          /** The saved record is read from the phone; if that fails, nothing is marked or written. */
          .effect({
            name: "readingSeen",
            sends: [seenRead, seenReadFailed],
            fn: ({ signal, emit }) =>
              runInvoke(
                signal,
                () => port.read(),
                (result) => {
                  const seen = (result as { seen?: SeenRecord } | null)?.seen;
                  if (seen === undefined) emit(seenReadFailed.create({ message: "no record" }));
                  else emit(seenRead.create({ seen }));
                },
                (message) => {
                  console.error("seen: could not read", message);
                  emit(seenReadFailed.create({ message }));
                },
              ),
          });
        m.any()
          /** The saved record arrived: its albums start the visit as known. */
          .on(seenRead, {
            handler: (e, opts) => {
              const { lastAlbum, known } = e.payload.seen;
              opts.context.set({
                lastAlbum,
                known,
                knownAtVisitStart: known,
                status: "ready",
                starting: [],
              });
              return {};
            },
          })
          /** The saved record could not be read: nothing is marked and nothing is written. */
          .on(seenReadFailed, {
            handler: (_e, opts) => {
              opts.context.set({ ...initialContext, status: "unreadable" });
              return {};
            },
          })
          /**
           * An album with no record starts one with its photos. Until the lists settle, the album is
           * starting: later lists add the photos it lacks. A settled list ends every start.
           * Nothing is set when nothing changed, so the change does not list again.
           */
          .on(albumsListed, {
            handler: (e, opts) => {
              const ctx = opts.context.get();
              if (ctx.status !== "ready") return {};
              const { albums, settled } = e.payload;
              const known = { ...ctx.known };
              const atStart = { ...ctx.knownAtVisitStart };
              let starting = ctx.starting;
              let knownChanged = false;
              for (const { albumId, photoIds } of albums) {
                const ids = known[albumId];
                if (ids === undefined) {
                  if (photoIds.length === 0) continue;
                  known[albumId] = photoIds;
                  atStart[albumId] = photoIds;
                  knownChanged = true;
                  if (!settled) starting = [...starting, albumId];
                  continue;
                }
                if (!ctx.starting.includes(albumId)) continue;
                const have = new Set(ids);
                const added = photoIds.filter((id) => !have.has(id));
                if (added.length === 0) continue;
                known[albumId] = [...ids, ...added];
                atStart[albumId] = [...(atStart[albumId] ?? ids), ...added];
                knownChanged = true;
              }
              const startingNext = settled ? [] : starting;
              if (!knownChanged && startingNext.length === ctx.starting.length) return {};
              const next = { ...ctx, known, knownAtVisitStart: atStart, starting: startingNext };
              opts.context.set(next);
              if (knownChanged) save(next);
              return {};
            },
          })
          /** The opened album is remembered and its photos saved as known; the marks stay until the visit ends. */
          .on(albumOpened, {
            handler: (e, opts) => {
              const ctx = opts.context.get();
              if (ctx.status !== "ready") return {};
              const { albumId, photoIds } = e.payload;
              const ids = ctx.known[albumId];
              const have = new Set(ids);
              const added = photoIds.filter((id) => !have.has(id));
              const known =
                ids === undefined ? ctx.known : { ...ctx.known, [albumId]: [...ids, ...added] };
              const next = { ...ctx, known, lastAlbum: albumId };
              opts.context.set(next);
              save(next);
              return {};
            },
          })
          /** Looked-at photos are saved as known; the marks on screen stay until the visit ends. */
          .on(photosLooked, {
            handler: (e, opts) => {
              const ctx = opts.context.get();
              const known = { ...ctx.known };
              let added = false;
              for (const { albumId, photoId } of e.payload.photos) {
                const ids = known[albumId];
                if (ids === undefined || ids.includes(photoId)) continue;
                known[albumId] = [...ids, photoId];
                added = true;
              }
              if (!added) return {};
              const next = { ...ctx, known };
              opts.context.set(next);
              save(next);
              return {};
            },
          })
          /** Leaving the page drops the marks of what was looked at. */
          .on(visitEnded, {
            handler: (_e, opts) => {
              const ctx = opts.context.get();
              opts.context.set({ ...ctx, knownAtVisitStart: ctx.known });
              return {};
            },
          });
      },
    });
  },
});

type SeenPhoto = { id: string; folderId?: string; mine?: boolean };

/** A photo is new when its album has a record from before this visit, the photo is not in it, and it is not the person's own. */
export function isNewPhoto(ctx: SeenContext, photo: SeenPhoto): boolean {
  if (photo.mine === true || photo.folderId === undefined) return false;
  const ids = ctx.knownAtVisitStart[photo.folderId];
  return ids !== undefined && !ids.includes(photo.id);
}

/** How many photos are new, in the given albums only when `albumIds` is given. */
export function newCount(ctx: SeenContext, photos: SeenPhoto[], albumIds?: string[]): number {
  return photos.filter(
    (p) =>
      isNewPhoto(ctx, p) &&
      (albumIds === undefined || (p.folderId !== undefined && albumIds.includes(p.folderId))),
  ).length;
}

/** Whether the record is still being read, usable, or could not be read. */
export function seenReady(snapshot: Snapshot<SeenContext>): "reading" | "ready" | "unreadable" {
  return snapshot.context.status;
}

export const seenActor = seenMachine.create({});

export const seen = {
  albumsListed: (albums: { albumId: string; photoIds: string[] }[], options: AlbumsListedOptions) =>
    seenActor.send(albumsListed.create({ albums, settled: options.settled })),
  albumOpened: (albumId: string, photoIds: string[]) =>
    seenActor.send(albumOpened.create({ albumId, photoIds })),
  photosLooked: (photos: { albumId: string; photoId: string }[]) =>
    seenActor.send(photosLooked.create({ photos })),
  visitEnded: () => seenActor.send(visitEnded.create()),
};
