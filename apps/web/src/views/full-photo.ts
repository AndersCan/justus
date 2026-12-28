import { watch } from "@mantaq/lit";
import type { OriginalChange, OriginalState, Photo } from "@justus/core";
import { photoKey } from "../machines/gallery-machine";
import {
  type FullPhotoState,
  fullPhotoEvents,
  fullPhotoMachine,
  isFullPhotoState,
} from "../machines/photo/full-photo-machine";
import { isHeldHere, isHolderConnected } from "../utils/video-words";
import { isVideoPhoto } from "./video-player";
import { type FullPhotoView, retryOpenPhoto } from "./viewer-slides";

export interface FullPhotoActorOptions {
  /** How long the small copy is awaited alone before its label shows. */
  waitMs?: number;
  /** Asks the open photo again; called once per retry the machine counts. */
  retry?: () => void;
}

/** The full copy of the open photo: one machine. Its wait and its retries run through the options. */
export function createFullPhotoActor(options: FullPhotoActorOptions = {}) {
  const { waitMs = 500, retry = () => retryOpenPhoto(document) } = options;
  const actor = fullPhotoMachine.create();
  let waitTimer: ReturnType<typeof setTimeout> | undefined;
  let shownKey = "";
  let shownRetries = 0;
  actor.on("change", {
    fn: (s) => {
      const at = s.path[0];
      const { id, retries } = s.context;
      const key = `${at}|${id}|${retries}`;
      if (key === shownKey) return;
      shownKey = key;
      clearTimeout(waitTimer);
      if (at === "gettingFull" && id !== undefined) {
        waitTimer = setTimeout(() => actor.send(fullPhotoEvents.waited.create({ id })), waitMs);
      }
      if (retries > shownRetries) queueMicrotask(retry);
      shownRetries = retries;
    },
  });
  return actor;
}

const fullPhotoActor = createFullPhotoActor();

/** Tells the machine that the open photo was opened or closed, or that a phone holding it connected. */
export interface TellFullPhotoOptions {
  changed: boolean;
}

/** Tells the full-copy machine what the viewer shows; a holder connecting, or an original that the list has in another state, is told once, not on every change. */
export function createTellFullPhoto(actor: ReturnType<typeof createFullPhotoActor>) {
  let shownConnected = false;
  let shownOriginal: OriginalState | undefined;
  return function tellFullPhoto(photo: Photo | undefined, options: TellFullPhotoOptions): void {
    const { changed } = options;
    const open = photo !== undefined && !isVideoPhoto(photo) ? photo : undefined;
    const connected = open !== undefined && isHolderConnected(open);
    if (changed) {
      if (open !== undefined) {
        actor.send(
          fullPhotoEvents.photoOpened.create({
            id: photoKey(open),
            isHere: isHeldHere(open),
            original: open.originalState,
          }),
        );
      } else {
        actor.send(fullPhotoEvents.closed.create());
      }
    } else if (open !== undefined && open.originalState !== shownOriginal) {
      const { originalState: original } = open;
      actor.send(fullPhotoEvents.originalTold.create({ id: photoKey(open), original }));
    } else if (connected && !shownConnected) {
      actor.send(fullPhotoEvents.holderConnected.create());
    }
    shownConnected = connected;
    shownOriginal = open?.originalState;
  };
}

export const tellFullPhoto = createTellFullPhoto(fullPhotoActor);

/** Where an original stands now, as a push told it. One that is not open changes nothing. */
export function originalTold(change: OriginalChange, folderId: string | undefined): void {
  const id = photoKey({ id: change.id, folderId });
  fullPhotoActor.send(fullPhotoEvents.originalTold.create({ id, original: change.state }));
}

function fullPhotoStateOf(name: string | undefined): FullPhotoState {
  return isFullPhotoState(name) ? name : "nothingOpen";
}

/** The open photo's full copy, as the viewer draws it and reports back. */
export const openFullPhoto: FullPhotoView = {
  drawn: (id) => fullPhotoActor.send(fullPhotoEvents.drawn.create({ id })),
  failed: (id) => fullPhotoActor.send(fullPhotoEvents.requestLost.create({ id })),
  withState: (draw) => watch(fullPhotoActor, (s) => draw(fullPhotoStateOf(s.path[0]))),
};
