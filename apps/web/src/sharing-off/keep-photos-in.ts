/**
 * While an album is on screen in which the Admin turned Sharing off for this person: the phone blocks screenshots
 * and recordings, and no press, right-click or drag gets a photo off the page. Best effort. Decision in
 * docs/adr/0012-sharing-per-person.md.
 */
import type { FolderSummary, Photo } from "@justus/core";
import { gateway } from "../gateway";
import { foldersActor } from "../machines/folders-machine";
import { lightboxActor } from "../machines/lightbox-machine";
import { type AppPage, currentPage, onPageChange } from "../machines/router-machine";
import { isStoreApp } from "../utils/is-store-app";
import "./keep-photos-in.css";

const KEPT_IN = "[data-photos-kept-in]";
const PHOTO = "img, video";

export interface OnScreen {
  page: AppPage | undefined;
  /** The open photo or video. */
  photo: Pick<Photo, "folderId"> | undefined;
  /** Every album on this device, archived ones too. */
  albums: readonly Pick<FolderSummary, "id" | "isSharingOff">[];
}

/**
 * - the page of an album (`photoAlbum`) with `isSharingOff` -> true
 * - an open photo of such an album, on any page -> true
 * - any other page or photo, or an album that is not in `albums` -> false
 */
export function isKeptIn(onScreen: OnScreen): boolean {
  const { page, photo, albums } = onScreen;
  const shown = new Set([
    photo?.folderId,
    page?.route === "photoAlbum" ? page.params.id : undefined,
  ]);
  return albums.some(({ id, isSharingOff }) => isSharingOff === true && shown.has(id));
}

type BlockScreenshots = (isBlocked: boolean) => Promise<unknown>;

/**
 * Tells the phone, one call after the other, what counts now.
 * - the first value -> sent, also false: a page that loads again can find the phone still blocking
 * - the same value again -> not sent
 * - a value while a call is under way -> sent after it; of several only the last, and none when it is what was sent last
 * - a call that rejects -> logged with `console.warn`, and the next value is sent as usual
 */
export function createScreenshotSwitch(block: BlockScreenshots): (isBlocked: boolean) => void {
  let wanted: boolean | undefined;
  let sent: boolean | undefined;
  let isSending = false;
  async function sendWanted(): Promise<void> {
    if (isSending) return;
    isSending = true;
    while (wanted !== undefined && wanted !== sent) {
      sent = wanted;
      try {
        await block(sent);
      } catch (thrown: unknown) {
        console.warn("justus:screenshots.not-told", thrown);
      }
    }
    isSending = false;
  }
  return (isBlocked) => {
    wanted = isBlocked;
    void sendWanted();
  };
}

/**
 * Stops the long press menu, the right-click menu and the drag of an `img` or `video`, or of a link or button around
 * one, while `html` has `data-photos-kept-in`. Anything else on the page keeps its menu. Returns a function that stops it.
 */
export function stopPhotoMenus(page: Document): () => void {
  function stopOnPhoto(event: Event): void {
    const { target } = event;
    if (!(target instanceof Element) || !page.documentElement.matches(KEPT_IN)) return;
    const holder = target.closest("img, video, a, button");
    if (holder?.matches(PHOTO) || holder?.querySelector(PHOTO)) event.preventDefault();
  }
  const events = ["contextmenu", "dragstart"];
  for (const name of events) page.addEventListener(name, stopOnPhoto);
  return () => {
    for (const name of events) page.removeEventListener(name, stopOnPhoto);
  };
}

/** Follows the page, the open photo and the albums, from now on. */
export function startKeepingPhotosIn(): void {
  const tellPhone = createScreenshotSwitch(async (isBlocked) => {
    const [error] = await gateway.share.blockScreenshots({ isBlocked });
    if (error) throw error;
  });
  function look(): void {
    const { folders, archived } = foldersActor.snapshot().context;
    const { photo } = lightboxActor.snapshot().context;
    const isKept = isKeptIn({ page: currentPage(), photo, albums: [...folders, ...archived] });
    document.documentElement.toggleAttribute("data-photos-kept-in", isKept);
    if (isStoreApp()) tellPhone(isKept);
  }
  stopPhotoMenus(document);
  onPageChange(look);
  lightboxActor.on("change", { fn: look });
  foldersActor.on("change", { fn: look });
  look();
}
