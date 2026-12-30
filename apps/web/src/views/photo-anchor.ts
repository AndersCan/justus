import { directive, type ElementPart, type PartInfo, PartType } from "lit-html/directive.js";
import { AsyncDirective } from "lit-html/async-directive.js";
import { lightboxActor } from "../machines/lightbox-machine";
import { noChange } from "lit-html";
import { photoKey } from "../machines/gallery-machine";

/** A photo tile's box on screen: `top` in px from the top of the screen. */
export type TileBox = { key: string; top: number; height: number };

export interface AnchorView {
  tiles: readonly TileBox[];
  screenHeight: number;
  scrollY: number;
  openKey: string | undefined;
  /** The tile held until now, with where it was on screen. */
  held: { key: string; top: number } | undefined;
}

/**
 * The tile to hold still while photos land: the open photo's tile; else the one already held,
 * while it has not moved on screen (new photos reflow the columns, and another tile takes its
 * old place); else the first tile wholly on screen; else the first partly on screen. None at
 * the top of the page with no photo open: new photos push down like a feed.
 */
export function pickAnchor(view: AnchorView): string | undefined {
  const { tiles, screenHeight, scrollY, openKey, held } = view;
  if (openKey !== undefined && tiles.some((tile) => tile.key === openKey)) return openKey;
  if (scrollY <= 0) return undefined;
  function onScreen(tile: TileBox) {
    return tile.top < screenHeight && tile.top + tile.height > 0;
  }
  const still = tiles.find(
    (tile) => tile.key === held?.key && Math.abs(tile.top - held.top) < 1 && onScreen(tile),
  );
  if (still) return still.key;
  const whole = tiles.find((tile) => tile.top >= 0 && tile.top + tile.height <= screenHeight);
  if (whole) return whole.key;
  return tiles.find(onScreen)?.key;
}

/** Where the element sits in the page, ignoring transforms (so a sliding tile counts as home). */
function documentTop(tile: HTMLElement): number {
  let top = 0;
  for (let at: Element | undefined = tile; at instanceof HTMLElement;) {
    top += at.offsetTop;
    at = at.offsetParent ?? undefined;
  }
  return top;
}

function measureTile(tile: HTMLElement): TileBox {
  return {
    key: tile.dataset.photoTile ?? "",
    top: documentTop(tile) - window.scrollY,
    height: tile.offsetHeight,
  };
}

function openPhotoKey(): string | undefined {
  const photo = lightboxActor.snapshot().context.photo;
  return photo ? photoKey(photo) : undefined;
}

type Held = { key: string; top: number; scrollY: number };

interface HeldMove {
  held: Held;
  /** How far the held tile moved in the document. */
  moved: number;
}

/** How far the page must scroll for the held tile to keep its place; a scroll the person made since is kept. */
function scrollNeeded(change: HeldMove): number {
  const { held, moved } = change;
  const now = window.scrollY;
  const bottom = document.documentElement.scrollHeight - window.innerHeight;
  // A page that got shorter under someone at its end was already scrolled up by the browser.
  const from = now < held.scrollY && now >= bottom - 1 ? held.scrollY : now;
  return from + moved - now;
}

/** The photo a turn of the phone keeps in view, and where it was on screen. */
interface Place {
  key: string;
  top: number;
  /** The page's width when the person left it here. */
  width: number;
  /** Where the last turn scrolled the page; until the person scrolls on, the next turn starts from this place too. */
  turnedTo?: number;
}

interface Turn {
  place: Place;
  tile: TileBox;
  isFirst: boolean;
  width: number;
  screenHeight: number;
}

/**
 * Where on screen the photo goes when the page got another width: where it was, moved no more than
 * it takes to be wholly on screen. Back at the width it was left at, exactly where it was. The
 * first photo is not moved up, so the top of the page stays in view above it.
 */
export function topAfterTurn(turn: Turn): number {
  const { place, tile, isFirst, width, screenHeight } = turn;
  if (isFirst || width === place.width) return place.top;
  return Math.max(0, Math.min(place.top, screenHeight - tile.height));
}

function pageWidth(): number {
  return document.documentElement.clientWidth;
}

let active: (() => void) | undefined;

/** Scrolls the page back by what a change moved the held photo. */
export function holdAnchor(): void {
  active?.();
}

class PhotoAnchor extends AsyncDirective {
  #settle: string | undefined;
  #root: Element | undefined;
  #held: Held | undefined;
  #place: Place | undefined;
  #width = 0;
  #observer: MutationObserver | undefined;
  #stopLightbox: (() => void) | undefined;
  #openKey: string | undefined;
  readonly #capture = () => this.capture();
  readonly #hold = () => this.restore();

  constructor(info: PartInfo) {
    super(info);
    if (info.type !== PartType.ELEMENT) throw new Error("photoAnchor-element-only");
  }

  render(_settle: string) {
    return noChange;
  }

  override update(part: ElementPart, [settle]: [string]) {
    if (!this.#root) this.#connect(part.element);
    if (settle !== this.#settle) {
      this.#settle = settle;
      this.#held = undefined;
      this.#place = undefined;
      queueMicrotask(this.#capture);
    }
    return noChange;
  }

  #connect(root: Element) {
    this.#root = root;
    this.#width = pageWidth();
    active = this.#hold;
    document.documentElement.style.overflowAnchor = "none";
    this.#observer = new MutationObserver(() => this.restore());
    this.#observer.observe(root, {
      childList: true,
      subtree: true,
      characterData: true,
      attributes: true,
    });
    window.addEventListener("scroll", this.#capture, { passive: true });
    window.addEventListener("resize", this.#capture);
    this.#stopLightbox = lightboxActor.on("change", {
      fn: () => {
        this.#openKey = openPhotoKey();
        this.restore();
      },
    });
  }

  capture() {
    const root = this.#root;
    if (!root) return;
    const all = [...root.querySelectorAll<HTMLElement>("[data-photo-tile]")];
    if (this.#width !== pageWidth()) this.#turn(all);
    const tiles: TileBox[] = [];
    const elements = new Map<string, HTMLElement>();
    /**
     * Tiles come in page order, so a search skips the ones wholly above the screen without
     * measuring them: a scroll costs the tiles on screen, not every tile above it.
     */
    let low = 0;
    let high = all.length;
    while (low < high) {
      const mid = (low + high) >> 1;
      if (documentTop(all[mid]) + all[mid].offsetHeight <= window.scrollY) low = mid + 1;
      else high = mid;
    }
    for (let index = low; index < all.length; index++) {
      const box = measureTile(all[index]);
      tiles.push(box);
      elements.set(box.key, all[index]);
      if (box.top >= window.innerHeight) break;
    }
    this.#keepPlace(tiles);
    const open = all.find((tile) => tile.dataset.photoTile === this.#openKey);
    if (open && !elements.has(this.#openKey ?? "")) {
      const box = measureTile(open);
      tiles.push(box);
      elements.set(box.key, open);
    }
    const key = pickAnchor({
      tiles,
      screenHeight: window.innerHeight,
      scrollY: window.scrollY,
      openKey: this.#openKey,
      held: this.#held && {
        key: this.#held.key,
        top: this.#held.top - this.#held.scrollY,
      },
    });
    const tile = key === undefined ? undefined : elements.get(key);
    this.#held =
      key === undefined || !tile
        ? undefined
        : { key, top: documentTop(tile), scrollY: window.scrollY };
  }

  /** Remembers the place for the next turn: the open photo when it is on screen, else the first one wholly on it. */
  #keepPlace(tiles: readonly TileBox[]) {
    if (this.#place && this.#place.turnedTo === window.scrollY) return;
    const screenHeight = window.innerHeight;
    const shown = tiles.filter((tile) => tile.top < screenHeight);
    const key = pickAnchor({
      tiles: shown,
      screenHeight,
      scrollY: window.scrollY,
      openKey: this.#openKey,
      held: undefined,
    });
    const tile = shown.find((candidate) => candidate.key === key);
    this.#place = tile && { key: tile.key, top: tile.top, width: this.#width };
  }

  /** The page has another width, so the photos stand in other rows: scrolls to where the place is now. */
  #turn(all: readonly HTMLElement[]) {
    this.#width = pageWidth();
    this.#held = undefined;
    const place = this.#place;
    const index = all.findIndex((tile) => tile.dataset.photoTile === place?.key);
    if (!place || index === -1) return;
    const tile = measureTile(all[index]);
    const top = topAfterTurn({
      place,
      tile,
      isFirst: index === 0,
      width: this.#width,
      screenHeight: window.innerHeight,
    });
    window.scrollBy({ top: tile.top - top, behavior: "instant" });
    this.#place = { ...place, turnedTo: window.scrollY };
  }

  restore() {
    const root = this.#root;
    const held = this.#held;
    const isHolding = held !== undefined && this.#width === pageWidth();
    if (!root || !isHolding) {
      this.capture();
      return;
    }
    const tile = [...root.querySelectorAll<HTMLElement>("[data-photo-tile]")].find(
      (candidate) => candidate.dataset.photoTile === held.key,
    );
    if (tile) {
      const delta = scrollNeeded({ held, moved: documentTop(tile) - held.top });
      if (delta !== 0) window.scrollBy({ top: delta, behavior: "instant" });
    }
    this.capture();
  }

  protected override disconnected() {
    this.#observer?.disconnect();
    window.removeEventListener("scroll", this.#capture);
    window.removeEventListener("resize", this.#capture);
    this.#stopLightbox?.();
    document.documentElement.style.overflowAnchor = "";
    if (active === this.#hold) active = undefined;
    this.#settle = undefined;
    this.#root = undefined;
  }
}

export const photoAnchor = directive(PhotoAnchor);
