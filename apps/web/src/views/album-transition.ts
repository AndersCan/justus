import type { AppPage } from "../machines/router-machine";
import { canMove, movePages } from "./page-transition";

const NAME = "data-vt";

/** Where the Albums grid was scrolled when an album opened. */
let gridY = 0;

/** Where the album page was scrolled when its Members page opened, and which album it was. */
let albumY = { id: "", y: 0 };

function cardOf(id: string): HTMLElement | undefined {
  return [...document.querySelectorAll<HTMLElement>("[data-album-card]")].find(
    (el) => el.dataset.albumCard === id,
  );
}

function inView(el: HTMLElement | undefined): el is HTMLElement {
  if (el === undefined) return false;
  const { top, bottom } = el.getBoundingClientRect();
  return bottom > 0 && top < window.innerHeight;
}

/** The cover's place: on the album's card in the grid, and among the album's own photos. */
function coverOnCard(id: string): HTMLElement | undefined {
  return cardOf(id)?.querySelector<HTMLElement>("[data-album-cover]") ?? undefined;
}

function coverInAlbum(): HTMLElement | undefined {
  const key = document.querySelector<HTMLElement>("[data-album-page]")?.dataset.albumPage;
  return key ? tileOf(key) : undefined;
}

function clearCover(): void {
  for (const el of document.querySelectorAll(`[${NAME}="cover"]`)) el.removeAttribute(NAME);
}

/**
 * Runs `apply` (the page swap). Opening an album from the grid moves its cover
 * to that photo's place in the album while the rest fades; going back moves it to the
 * card again. A cover that is off screen on either page fades with the rest. Anything
 * else, Reduce motion, or a web view without view transitions swaps plainly. The grid
 * scroll is restored in every case.
 */
export function albumSwap(
  from: AppPage | undefined,
  to: AppPage | undefined,
  apply: () => void,
): void {
  const opening = from?.route === "photoAlbums" && to?.route === "photoAlbum";
  const closing = from?.route === "photoAlbum" && to?.route === "photoAlbums";
  if (!opening && !closing) {
    // Read before the swap: the album's scroll is gone once Members has replaced it.
    if (from?.route === "photoAlbum" && to?.route === "album") {
      albumY = { id: from.params.id ?? "", y: window.scrollY };
    }
    apply();
    // Members opens at its top: its header carries More options, and the album's scroll would hide it.
    if (from?.route !== "album" && to?.route === "album") window.scrollTo(0, 0);
    // Back from that album's Members: the album opens where it was left.
    if (from?.route === "album" && to?.route === "photoAlbum" && to.params.id === albumY.id) {
      window.scrollTo(0, albumY.y);
    }
    return;
  }
  if (opening) gridY = window.scrollY;
  const id = opening ? to.params.id : from.params.id;
  const land = () => {
    apply();
    window.scrollTo(0, opening ? 0 : gridY);
  };
  if (!canMove()) return land();

  clearCover();
  const leaving = opening ? coverOnCard(id) : coverInAlbum();
  const moves = inView(leaving);
  if (moves) leaving.setAttribute(NAME, "cover");
  movePages(opening ? "album-open" : "album-close", {
    apply: () => {
      clearCover();
      land();
      // A tab tapped mid-way leaves the name on a page that is kept for later: this one, perhaps.
      clearCover();
      const arriving = opening ? coverInAlbum() : coverOnCard(id);
      if (moves && inView(arriving)) arriving.setAttribute(NAME, "cover");
    },
    done: clearCover,
  });
}

export function tileOf(key: string): HTMLElement | undefined {
  return [...document.querySelectorAll<HTMLElement>("[data-photo-tile]")].find(
    (el) => el.dataset.photoTile === key,
  );
}

export type PhotoMove = "open" | "close";

/** The longest time between the two taps of a double tap. */
const DOUBLE_TAP_MS = 500;

/** How far outside the tile the second tap can land when the first one was at its edge. */
const DOUBLE_TAP_PX = 24;

/** The tap that opened the viewer: when, and on which tile. */
interface OpeningTap {
  at: number;
  tile: DOMRect;
}

/** Whether this press is the second tap of a double tap on the tile, meant for the tile and not for what grew over it. */
function isSecondTap(event: MouseEvent, opening: OpeningTap): boolean {
  const { left, right, top, bottom } = opening.tile;
  const { clientX: x, clientY: y } = event;
  return (
    event.timeStamp - opening.at < DOUBLE_TAP_MS &&
    x > left - DOUBLE_TAP_PX &&
    x < right + DOUBLE_TAP_PX &&
    y > top - DOUBLE_TAP_PX &&
    y < bottom + DOUBLE_TAP_PX
  );
}

/**
 * While the viewer grows, the page below takes no press: each one lands on the page's root. A press
 * on a video's play button ends the growing and is passed on, inside the same click, since sound
 * starts only from there. Other buttons get nothing, or a double tap on a tile could press them.
 */
function passPlayOn(transition: ViewTransition, opening: OpeningTap): void {
  const root = document.documentElement;
  function press(event: MouseEvent): void {
    if (event.target !== root || isSecondTap(event, opening)) return;
    transition.skipTransition();
    const under = document.elementFromPoint(event.clientX, event.clientY);
    under?.closest<HTMLElement>("[data-play-video]")?.click();
  }
  root.addEventListener("click", press);
  transition.finished.catch(() => {}).finally(() => root.removeEventListener("click", press));
}

/** The photo transition running now; a skipped one must not clear its names. */
let photoTransition: ViewTransition | undefined;

/**
 * Runs `apply` (opening or closing the viewer). Opening grows the tile of `key`
 * into the viewer's photo; closing shrinks it back into that tile. No tile, Reduce
 * motion or no view transitions: plain.
 */
export function photoSwap(key: string, move: PhotoMove, apply: () => void): void {
  const tile = tileOf(key);
  if (tile === undefined || !canMove()) {
    return apply();
  }
  const root = document.documentElement;
  root.setAttribute("data-vt-photo", "");
  const opening = { at: performance.now(), tile: tile.getBoundingClientRect() };
  if (move === "open") tile.setAttribute(NAME, "photo");
  const transition = document.startViewTransition(() => {
    tile.removeAttribute(NAME);
    apply();
    if (move === "close") tileOf(key)?.setAttribute(NAME, "photo");
  });
  photoTransition = transition;
  if (move === "open") passPlayOn(transition, opening);
  transition.ready.catch(() => {});
  transition.finished
    .catch(() => {})
    .finally(() => {
      if (photoTransition !== transition) return;
      photoTransition = undefined;
      root.removeAttribute("data-vt-photo");
      for (const el of document.querySelectorAll(`[data-photo-tile][${NAME}]`)) {
        el.removeAttribute(NAME);
      }
    });
}
