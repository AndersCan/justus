import type { ComputerProgress, OwnComputer } from "@justus/core";
import { copy } from "../../copy/copy";

interface ProgressOptions {
  isOnline: boolean;
}

/** Under the computer's name: "42 photos left to save", or that it has everything, without the originals somebody cleared there or the albums somebody switched off. While it is off, only what it had then. */
export function progressWords(saves: ComputerProgress, options: ProgressOptions): string {
  const { photosLeft, albumsLeft, notKept: n = 0, albumsOff = 0 } = saves;
  if (albumsLeft > 0) return copy("own_computers.albums_left_here", { n: albumsLeft });
  if (photosLeft > 0) return copy("own_computers.photos_left_here", { n: photosLeft });
  if (n > 0 && options.isOnline) return copy("own_computers.has_everything_except_here", { n });
  if (n > 0) return copy("own_computers.had_everything_except_here", { n });
  if (albumsOff > 0) {
    return options.isOnline
      ? copy("own_computers.has_all_but_albums", { n: albumsOff })
      : copy("own_computers.had_all_but_albums", { n: albumsOff });
  }
  return options.isOnline
    ? copy("own_computers.has_everything_here")
    : copy("own_computers.had_everything_here");
}

/** The same where its name does not stand above: "42 photos left to save to Home Mac". */
export function namedProgress(computer: OwnComputer): string | undefined {
  const { name, saves, isOnline } = computer;
  if (saves === undefined) return undefined;
  const { photosLeft: n, albumsLeft, notKept = 0, albumsOff = 0 } = saves;
  if (albumsLeft === 0 && n > 0) return copy("own_computers.photos_left", { n, name });
  const hasAll = albumsLeft === 0 && notKept === 0 && albumsOff === 0;
  if (hasAll && isOnline) return copy("own_computers.has_everything", { name });
  return progressWords(saves, { isOnline });
}
