import type { DeletedPhotoKept } from "@justus/core";
import { Actor, event, machine, state } from "@mantaq/core";
import { gateway } from "../../gateway";

/**
 * On a person's computer: what they added and then deleted, or the Admin took out. It stays there for 30
 * days, and somebody at the computer can copy it to the Downloads folder (docs/adr/0009-a-person-has-devices.md).
 */

export type DeletedPhotosPort = Pick<typeof gateway.computers, "saveDeleted">;

interface DeletedPhotosContext {
  photos: readonly DeletedPhotoKept[];
  /** Ids of those copied since this window opened. */
  saved: readonly string[];
}

const nothingDeleted: DeletedPhotosContext = { photos: [], saved: [] };

/** One photo by its id; undefined is all of them. */
interface Wanted {
  id?: string | undefined;
}

/** The photos show, each with the days it has left. */
const listingDeletedPhotos = state("listingDeletedPhotos")();
/** One or all of them are copied to the Downloads folder. */
const savingDeletedPhotos = state("savingDeletedPhotos")<{
  wanted: Wanted;
  /** What the list had of them when it started. */
  ids: readonly string[];
}>();

/** The backend said which photos it keeps. */
export const deletedPhotosRead = event("deletedPhotosRead")<Pick<DeletedPhotosContext, "photos">>();
/** Somebody at the computer wants one of the photos, or all. */
export const saveDeletedPhotos = event("saveDeletedPhotos")<Wanted>();

/** Every photo they wanted is in the Downloads folder, or not. */
const copyingEnded = event("copyingEnded")<{ isAllSaved: boolean }>();

/** Tells the app to say how it went. */
export const deletedPhotosSaved = event("deletedPhotosSaved")<Wanted & { isAllSaved: boolean }>();

interface CopyOptions {
  port: DeletedPhotosPort;
}

function copyThem(wanted: Wanted, options: CopyOptions): Promise<boolean> {
  const { id } = wanted;
  return options.port.saveDeleted(id === undefined ? undefined : [id]).then(
    ([error, result]) => error === null && result.failed === 0,
    () => false,
  );
}

export const deletedPhotosMachine = machine("deletedPhotos", {
  create: (options: { port?: DeletedPhotosPort }) => {
    const { port = gateway.computers } = options;
    return Actor({
      inputs: [deletedPhotosRead, saveDeletedPhotos],
      internal: [copyingEnded],
      outputs: [deletedPhotosSaved],
      states: [listingDeletedPhotos, savingDeletedPhotos],
      initial: listingDeletedPhotos,
      context: nothingDeleted,
      setup: (m) => {
        m.any()
          /** The newest word counts. A photo goes from the list after its 30 days. */
          .on(deletedPhotosRead, {
            handler: (e, { context }) => {
              context.set({ ...context.get(), ...e.payload });
              return {};
            },
          });

        m.state(listingDeletedPhotos)
          /** The copying starts. */
          .on(saveDeletedPhotos, {
            to: [savingDeletedPhotos],
            handler: (e, { context }) => {
              const { id } = e.payload;
              const all = context.get().photos.map((photo) => photo.id);
              const ids = id === undefined ? all : [id];
              return { state: savingDeletedPhotos.create({ wanted: e.payload, ids }) };
            },
          });

        m.state(savingDeletedPhotos)
          /** The backend copies them. They stay in the list too. */
          .effect({
            name: "copyingToDownloads",
            sends: [copyingEnded],
            fn: async ({ signal, emit, state: current }) => {
              const isAllSaved = await copyThem(current.payload.wanted, { port });
              if (!signal.aborted) emit(copyingEnded.create({ isAllSaved }));
            },
          })
          /** The app says that they are in Downloads, or that they can try again. */
          .on(copyingEnded, {
            to: [listingDeletedPhotos],
            handler: (e, { state: current, context }) => {
              const { photos, saved } = context.get();
              const { wanted, ids } = current.payload;
              if (e.payload.isAllSaved) context.set({ photos, saved: [...saved, ...ids] });
              return {
                state: listingDeletedPhotos,
                emit: [deletedPhotosSaved.create({ ...wanted, ...e.payload })],
              };
            },
          });
      },
    });
  },
});
