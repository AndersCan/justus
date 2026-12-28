import type { Clock } from "@mantaq/core";
import type { OriginalFacts, ShownFormat } from "@justus/core";

export interface WaitOptions {
  isWanted(): boolean;
}

/** What this phone's page can draw. */
export interface ShownFormats {
  set(formats: readonly ShownFormat[]): void;
  /** Undefined for a format the page has not told about yet. */
  canShow(format: OriginalFacts["format"]): boolean | undefined;
  /** As `canShow`, but waits for the page to tell. One that never does cannot show it. */
  waitToShow(format: OriginalFacts["format"], options: WaitOptions): Promise<boolean>;
}

/** Every page Justus runs in draws these, so they need no waiting. */
const DRAWN_ANYWHERE: ReadonlySet<string> = new Set(["jpeg", "png", "webp"]);
const LOOK_EVERY_MS = 200;
/** The page tests its samples right after it starts. */
const LONGEST_WAIT_MS = 10_000;

export function createShownFormats(clock: Clock): ShownFormats {
  let shown: ReadonlySet<string> | undefined;

  function canShow(format: OriginalFacts["format"]): boolean | undefined {
    if (format === "jpeg") return true;
    if (shown !== undefined) return shown.has(format);
    return DRAWN_ANYWHERE.has(format) ? true : undefined;
  }

  return {
    set(formats) {
      shown = new Set(formats);
    },
    canShow,
    async waitToShow(format, options) {
      const giveUpAt = clock.now() + LONGEST_WAIT_MS;
      while (canShow(format) === undefined && options.isWanted() && clock.now() < giveUpAt) {
        await new Promise<void>((resolve) => {
          clock.setTimeout(LOOK_EVERY_MS, { cb: resolve });
        });
      }
      return canShow(format) ?? false;
    },
  };
}
