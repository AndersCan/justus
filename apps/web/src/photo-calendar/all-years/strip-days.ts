import { noChange } from "lit-html";
import { AsyncDirective } from "lit-html/async-directive.js";
import { directive, type ElementPart, type PartInfo, PartType } from "lit-html/directive.js";
import type { AlbumCover } from "../../cover-photo/cover-photo";
import { photoKey } from "../../machines/gallery-machine";
import { isPictureHere, knownColor, learnColors } from "./day-colors";
import { type DayPeekOptions, followPeeks } from "./day-peek";

export interface StripDaysOptions extends Pick<DayPeekOptions, "dayOf" | "openDay"> {
  /** The photos whose colors the days take. */
  covers: readonly AlbumCover[];
}

/** Learns the colors of the days inside the element, and shows the photo of the day a finger slides over. */
class StripDays extends AsyncDirective {
  #root: HTMLElement | undefined;
  #options: StripDaysOptions | undefined;
  #over: AbortController | undefined;
  #learning: AbortController | undefined;
  /** The covers the colors were last asked for. */
  #asked = "";

  constructor(info: PartInfo) {
    super(info);
    if (info.type !== PartType.ELEMENT) throw new TypeError();
  }

  render(_options: StripDaysOptions) {
    return noChange;
  }

  override update(part: ElementPart, [options]: [StripDaysOptions]) {
    if (!(part.element instanceof HTMLElement)) return noChange;
    this.#root = part.element;
    this.#options = options;
    if (this.isConnected) this.#start();
    return noChange;
  }

  #start() {
    const root = this.#root;
    const options = this.#options;
    if (root === undefined || options === undefined) return;
    if (this.#over === undefined) {
      this.#over = new AbortController();
      followPeeks(root, {
        dayOf: (day) => this.#options?.dayOf(day),
        openDay: (day, tile) => this.#options?.openDay(day, tile),
        signal: this.#over.signal,
      });
    }
    const unknown = options.covers.filter(
      ({ photo }) => isPictureHere(photo) && knownColor(photoKey(photo)) === undefined,
    );
    const unknownKeys = unknown.map(({ photo }) => photoKey(photo));
    const asked = unknownKeys.join("\n");
    if (asked === "" || asked === this.#asked) return;
    this.#asked = asked;
    this.#learning?.abort();
    this.#learning = new AbortController();
    void learnColors(unknown, {
      signal: this.#learning.signal,
      onLearned: (keys) => stripDaysPaint(root, { keys }),
    });
  }

  protected override disconnected() {
    this.#over?.abort();
    this.#over = undefined;
    this.#learning?.abort();
    this.#learning = undefined;
    this.#asked = "";
  }

  protected override reconnected() {
    this.#start();
  }
}

interface StripDaysPaintOptions {
  keys: readonly string[];
}

/** Gives the days of these photos their color, without drawing the page again. */
function stripDaysPaint(root: HTMLElement, options: StripDaysPaintOptions): void {
  const learned = new Set(options.keys);
  for (const tile of root.querySelectorAll<HTMLElement>("[data-day]")) {
    const key = tile.dataset.photoTile ?? "";
    if (learned.has(key)) tile.style.backgroundColor = knownColor(key) ?? "";
  }
}

export const stripDays = directive(StripDays);
