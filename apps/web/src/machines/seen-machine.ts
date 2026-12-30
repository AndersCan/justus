import { Actor, event, machine, state, type Snapshot } from "@mantaq/core";
import type { SeenRecord } from "@justus/core";
import { gateway } from "../gateway";
import { askBackend } from "./actor-utils";

/**
 * What this phone has shown, kept in a file the phone owns. A photo of
 * somebody else is new when it was not in its listed album as the page was
 * last opened or left; the marks stay until the person leaves. The app closed
 * on the page did not leave it, so what arrived there is new at the next
 * start. Photos > All marks nothing.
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

/** An album and the photos in it now. */
export interface AlbumPhotos {
  albumId: string;
  photoIds: string[];
}

/** Options for a list of albums: `settled` is false while the gallery or folders are still loading. */
export interface AlbumsListedOptions {
  settled: boolean;
}

/** Albums were listed with their photos. */
const albumsListed = event("ALBUMS_LISTED")<
  {
    albums: AlbumPhotos[];
  } & AlbumsListedOptions
>();
/** The album's photo page opened with these photos in it. */
const albumOpened = event("ALBUM_OPENED")<AlbumPhotos>();
/** The person left the page. When it was an album's, its photos stop being new. */
const visitEnded = event("VISIT_ENDED")<{ album: AlbumPhotos | undefined }>();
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

/** The record with these photos in it, or the same record when it has them all or none of this album. */
function withKnown(known: SeenContext["known"], album: AlbumPhotos): SeenContext["known"] {
  const ids = known[album.albumId];
  if (ids === undefined) return known;
  const have = new Set(ids);
  const added = album.photoIds.filter((id) => !have.has(id));
  return added.length === 0 ? known : { ...known, [album.albumId]: [...ids, ...added] };
}

/** The port is injected so tests can drive the machine. */
export const seenMachine = machine("seen", {
  create: (options: { port?: SeenPort }) => {
    const { port = gateway.seen } = options;

    /** Saves the record without the albums still starting; a failure is logged and the next change writes it again. */
    function save(context: SeenContext) {
      const known = Object.fromEntries(
        Object.entries(context.known).filter(([albumId]) => !context.starting.includes(albumId)),
      );
      const record: SeenRecord = { version: 1, known };
      if (context.lastAlbum !== undefined) record.lastAlbum = context.lastAlbum;
      port.write(record).then(
        ([err]) => {
          if (err) console.error("seen: could not save", err);
        },
        (e) => console.error("seen: could not save", e),
      );
    }

    return Actor({
      inputs: [albumsListed, albumOpened, visitEnded],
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
            fn: (input) =>
              askBackend(input, {
                ask: () => port.read(),
                done: (result) =>
                  result?.seen
                    ? seenRead.create({ seen: result.seen })
                    : seenReadFailed.create({ message: "no record" }),
                failed: ({ message }) => {
                  console.error("seen: could not read", message);
                  return seenReadFailed.create({ message });
                },
              }),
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
           * Nothing is set when nothing changed, so the change does not list again. Only a settled list saves:
           * an album still starting is not saved until it settles.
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
              const settledWithChange = settled && knownChanged;
              const startEnded = settled && ctx.starting.length > 0;
              if (settledWithChange || startEnded) save(next);
              return {};
            },
          })
          /** The opened album is remembered and its photos saved as known; the marks stay until the visit ends. */
          .on(albumOpened, {
            handler: (e, opts) => {
              const ctx = opts.context.get();
              if (ctx.status !== "ready") return {};
              const known = withKnown(ctx.known, e.payload);
              const next = { ...ctx, known, lastAlbum: e.payload.albumId };
              opts.context.set(next);
              save(next);
              return {};
            },
          })
          /** Leaving the page drops the marks. What arrived in the album meanwhile is saved as known too. */
          .on(visitEnded, {
            handler: (e, opts) => {
              const ctx = opts.context.get();
              const { album } = e.payload;
              const known = album ? withKnown(ctx.known, album) : ctx.known;
              const next = { ...ctx, known, knownAtVisitStart: known };
              opts.context.set(next);
              if (known !== ctx.known) save(next);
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
  albumsListed: (albums: AlbumPhotos[], options: AlbumsListedOptions) =>
    seenActor.send(albumsListed.create({ albums, settled: options.settled })),
  albumOpened: (albumId: string, photoIds: string[]) =>
    seenActor.send(albumOpened.create({ albumId, photoIds })),
  /** `album`: the album whose page was left, with its photos now. */
  visitEnded: (album?: AlbumPhotos) => seenActor.send(visitEnded.create({ album })),
};
