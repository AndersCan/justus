import { onOutput } from "@mantaq/sugar";
import { gallery } from "./gallery-machine";
import { batchEnded, isAdding, photoAddActor } from "./photo-add-machine";

/** Every photo that goes in pushes, and one read of the list reads the whole album. */
const READ_EVERY_MS = 1000;

interface PacedReloadOptions {
  load(): void;
  /** Whether photos are going in. */
  isAdding(): boolean;
}

/** Reads the photo list on a push: at once, but while photos go in at most once a second. */
export function createPacedReload(options: PacedReloadOptions) {
  let lastRead = Number.NEGATIVE_INFINITY;
  let timer: ReturnType<typeof setTimeout> | undefined;
  function read() {
    clearTimeout(timer);
    timer = undefined;
    lastRead = Date.now();
    options.load();
  }
  return {
    /** The album changed. */
    changed() {
      if (timer !== undefined) return;
      const wait = options.isAdding() ? lastRead + READ_EVERY_MS - Date.now() : 0;
      if (wait <= 0) read();
      else timer = setTimeout(read, wait);
    },
    /** The photos are in: a read that waits is not kept waiting. */
    addEnded() {
      if (timer !== undefined) read();
    },
  };
}

export const photoList = createPacedReload({
  load: () => gallery.load(),
  isAdding: () => isAdding(photoAddActor.snapshot()),
});

/** Call once, at start. */
export function readPhotosWhenAddEnds(): void {
  onOutput(photoAddActor, (output) => {
    if (batchEnded.is(output)) photoList.addEnded();
  });
}
