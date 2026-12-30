import { directive, type ElementPart, type PartInfo, PartType } from "lit-html/directive.js";
import { AsyncDirective } from "lit-html/async-directive.js";
import { lightboxActor } from "../machines/lightbox-machine";
import { noChange } from "lit-html";
import { aboveScreen, movePage, pageScroll, scrollEnd } from "../still-page/still-page";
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

/** Where the element sits in the page, ignoring transforms (so a sliding tile counts as home). A page held still behind a
 * sheet stands as far above the screen as it is scrolled. */
function documentTop(tile: HTMLElement): number {
  let top = aboveScreen();
  for (let at: Element | undefined = tile; at instanceof HTMLElement;) {
    top += at.offsetTop;
    at = at.offsetParent ?? undefined;
  }
  return top;
}

function measureTile(tile: HTMLElement): TileBox {
  return {
    key: tile.dataset.photoTile ?? "",
    top: documentTop(tile) - pageScroll(),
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
  const now = pageScroll();
  const bottom = scrollEnd();
  // A page that got shorter under someone at its end was already scrolled up by the browser.
  const from = now < held.scrollY && now >= bottom - 1 ? held.scrollY : now;
  return from + moved - now;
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
      queueMicrotask(this.#capture);
    }
    return noChange;
  }

  #connect(root: Element) {
    this.#root = root;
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
      if (documentTop(all[mid]) + all[mid].offsetHeight <= pageScroll()) low = mid + 1;
      else high = mid;
    }
    for (let index = low; index < all.length; index++) {
      const box = measureTile(all[index]);
      tiles.push(box);
      elements.set(box.key, all[index]);
      if (box.top >= window.innerHeight) break;
    }
    const open = all.find((tile) => tile.dataset.photoTile === this.#openKey);
    if (open && !elements.has(this.#openKey ?? "")) {
      const box = measureTile(open);
      tiles.push(box);
      elements.set(box.key, open);
    }
    const key = pickAnchor({
      tiles,
      screenHeight: window.innerHeight,
      scrollY: pageScroll(),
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
        : { key, top: documentTop(tile), scrollY: pageScroll() };
  }

  restore() {
    const root = this.#root;
    const held = this.#held;
    if (!root || !held) {
      this.capture();
      return;
    }
    const tile = [...root.querySelectorAll<HTMLElement>("[data-photo-tile]")].find(
      (candidate) => candidate.dataset.photoTile === held.key,
    );
    if (tile) {
      const delta = scrollNeeded({ held, moved: documentTop(tile) - held.top });
      if (delta !== 0) movePage(delta);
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
