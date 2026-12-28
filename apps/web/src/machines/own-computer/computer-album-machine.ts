import { Actor, event, machine, state } from "@mantaq/core";

/**
 * Design only, no app code runs it yet. One album on the person's own computer.
 * The computer hears of every album the person is in and saves it, with no
 * window open. It loses the album when the person does.
 */

/** The person is not in this album, as far as the computer knows. */
const albumNotHeardOf = state("albumNotHeardOf")();
/** The computer knows the album and looks for a phone that has it. */
const lookingForAlbum = state("lookingForAlbum")();
/** The computer saves the photos and videos: "42 photos left to save to Home Mac". */
const savingAlbum = state("savingAlbum")<{ photosLeft: number }>();
/** The computer has every photo of the album. */
const albumSaved = state("albumSaved")();
/** The person was removed from the album, and the computer deleted it. */
const albumGoneAfterRemove = state("albumGoneAfterRemove")();
/** The person shut the computer out, and it has no copy of the album. Until it connects and hears this, the photos it saved are still on it. */
const albumGoneAfterShutOut = state("albumGoneAfterShutOut")().final();

/** The person's phone is in the album, and tells its computer. */
export const personIsInAlbum = event("personIsInAlbum")();
/** How many photos of this album are not on the computer yet. */
export const albumPhotosLeft = event("albumPhotosLeft")<{
  /** @example 42 */
  photosLeft: number;
}>();
/** The computer hears that the Admin removed the person, or that they left. The newest word counts, as in `personInAlbum`. */
export const removeHeard = event("removeHeard")();
/** The computer hears that the person shut it out. */
export const shutOutHeardForAlbum = event("shutOutHeardForAlbum")();

/** Deletes the album from the computer. */
export const deleteAlbumHere = event("deleteAlbumHere")();

export const computerAlbumMachine = machine("computerAlbum", {
  create: () =>
    Actor({
      inputs: [personIsInAlbum, albumPhotosLeft, removeHeard, shutOutHeardForAlbum],
      outputs: [deleteAlbumHere],
      states: [
        albumNotHeardOf,
        lookingForAlbum,
        savingAlbum,
        albumSaved,
        albumGoneAfterRemove,
        albumGoneAfterShutOut,
      ],
      initial: albumNotHeardOf,
      setup: (m) => {
        for (const from of [albumNotHeardOf, albumGoneAfterRemove]) {
          m.state(from)
            /** The person joined, also again after a Remove: the computer looks for the album by itself. */
            .on(personIsInAlbum, {
              to: [lookingForAlbum],
              handler: () => ({ state: lookingForAlbum }),
            })
            /** The person shut the computer out: it never gets this album, also when they join later. */
            .on(shutOutHeardForAlbum, {
              to: [albumGoneAfterShutOut],
              handler: () => ({ state: albumGoneAfterShutOut }),
            });
        }

        for (const from of [lookingForAlbum, savingAlbum, albumSaved]) {
          m.state(from)
            /** The count changes: at none left the album is saved, and a new photo starts it again. */
            .on(albumPhotosLeft, {
              to: [savingAlbum, albumSaved],
              handler: (e) => {
                const { photosLeft } = e.payload;
                return photosLeft > 0
                  ? { state: savingAlbum.create({ photosLeft }) }
                  : { state: albumSaved };
              },
            })
            /** The Admin removed the person: the album goes from the computer too. */
            .on(removeHeard, {
              to: [albumGoneAfterRemove],
              handler: () => ({ state: albumGoneAfterRemove, emit: [deleteAlbumHere.create()] }),
            })
            /** The person shut the computer out: the album goes. */
            .on(shutOutHeardForAlbum, {
              to: [albumGoneAfterShutOut],
              handler: () => ({ state: albumGoneAfterShutOut, emit: [deleteAlbumHere.create()] }),
            });
        }
      },
    }),
});
