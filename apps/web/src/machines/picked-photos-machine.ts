import { Actor, event, machine, state, type Snapshot } from "@mantaq/core";
import type { PickedVideoItem } from "@justus/core";
import type { AddSource } from "./gallery-machine";

/**
 * Photos she picked on Photos > All or Added by me wait here, in picked order,
 * until she taps an album on the sheet. Cancelling drops them.
 */

/** A browser's files, or what the phone app read when its own picker closed. */
export type HeldVideos = { files: File[] } | { items: PickedVideoItem[] };

export type PickedPhotosContext = { photos: AddSource[]; videos?: HeldVideos };

/** No photos are held; no sheet. */
const noPickedPhotos = state("noPickedPhotos")();
/** The sheet "Add 5 photos to" is open over Photos, holding the photos in picked order. */
const choosingAlbumForPickedPhotos = state("choosingAlbumForPickedPhotos")();

/** She picked photos, videos or both on Photos > All or Added by me. */
const photosPicked = event("PHOTOS_PICKED")<PickedPhotosContext>();
/** The album she tapped took them; the gallery's batch holds them now. */
const addStarted = event("ADD_STARTED")();
/** She closed the sheet: Not now, Escape, Back or a tap outside. */
const cancelled = event("CANCEL")();

const initialContext: PickedPhotosContext = { photos: [] };

function videoCount(videos: HeldVideos | undefined): number {
  if (!videos) return 0;
  return "files" in videos ? videos.files.length : videos.items.length;
}

/** Reading videos takes a while, so she may have picked more meanwhile: one sheet holds both picks. */
function withMore(held: PickedPhotosContext, more: PickedPhotosContext): PickedPhotosContext {
  return {
    photos: [...held.photos, ...more.photos],
    videos: joinVideos(held.videos, more),
  };
}

function joinVideos(held: HeldVideos | undefined, more: PickedPhotosContext) {
  const { videos } = more;
  if (!held || !videos) return held ?? videos;
  if ("files" in held && "files" in videos) return { files: [...held.files, ...videos.files] };
  if ("items" in held && "items" in videos) return { items: [...held.items, ...videos.items] };
  return held;
}

export const pickedPhotosMachine = machine("pickedPhotos", {
  create: () => {
    return Actor({
      inputs: [photosPicked, addStarted, cancelled],
      internal: [],
      outputs: [],
      states: [noPickedPhotos, choosingAlbumForPickedPhotos],
      initial: noPickedPhotos,
      context: initialContext,
      setup: (m) => {
        m.state(noPickedPhotos)
          /** Picked photos are held and the sheet opens; an empty pick opens nothing. */
          .on(photosPicked, {
            to: [choosingAlbumForPickedPhotos],
            handler: (e, opts) => {
              if (e.payload.photos.length + videoCount(e.payload.videos) === 0) return {};
              opts.context.set(e.payload);
              return { state: choosingAlbumForPickedPhotos };
            },
          });
        m.state(choosingAlbumForPickedPhotos)
          /** A second pick joins the first. */
          .on(photosPicked, {
            to: [],
            handler: (e, opts) => {
              opts.context.set(withMore(opts.context.get(), e.payload));
              return {};
            },
          });
        for (const ev of [addStarted, cancelled]) {
          m.state(choosingAlbumForPickedPhotos)
            /** The album took them, or she closed the sheet: nothing is held. */
            .on(ev, {
              to: [noPickedPhotos],
              handler: (_e, opts) => {
                opts.context.set({ photos: [] });
                return { state: noPickedPhotos };
              },
            });
        }
      },
    });
  },
});

export const pickedPhotosActor = pickedPhotosMachine.create();

export const pickedPhotos = {
  picked: (photos: AddSource[], options: Pick<PickedPhotosContext, "videos"> = {}) =>
    pickedPhotosActor.send(photosPicked.create({ photos, ...options })),
  addStarted: () => pickedPhotosActor.send(addStarted.create()),
  cancel: () => pickedPhotosActor.send(cancelled.create()),
};

/** What the sheet reads: open or not, and how many photos and videos it holds. */
export function pickedPhotosViewOf(s: Snapshot<PickedPhotosContext>): {
  asking: boolean;
  count: number;
  videos: number;
} {
  return {
    asking: s.path[0] === "choosingAlbumForPickedPhotos",
    count: s.context.photos.length,
    videos: videoCount(s.context.videos),
  };
}
