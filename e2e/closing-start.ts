import type { Page } from "@playwright/test";
import { copyText } from "./copy.ts";

/** How the moving picture starts: its box at the first frame, and what the tile's copy shows. */
export interface ClosingStart {
  width: number;
  height: number;
  /** Width over height at the last frame. */
  endRatio: number;
  /** The `display` of the copy that is not the moving picture when closing: the tile's own copy. */
  tileCopy: string;
  /** The `display` of the copy that is not the moving picture when opening: the tile's copy. */
  openTileCopy: string;
  /** The animation on the old picture, when it has one: `page-out` is the fade with no tile. */
  oldAnimation: string;
}

export interface MeasureStartOptions {
  /** A click that opens or closes the viewer. */
  act: () => Promise<void>;
}

/**
 * Runs `act` (a click that opens or closes the viewer), and measures the moving picture at its
 * first frame. Fails with a timeout if no view transition starts after `act`.
 */
export async function measureStart(
  page: Page,
  options: MeasureStartOptions,
): Promise<ClosingStart> {
  await page.evaluate(() => {
    const real = document.startViewTransition.bind(document);
    Object.assign(window, {
      startedTransition: new Promise<ViewTransition | undefined>((resolve) => {
        setTimeout(() => resolve(undefined), 5000);
        document.startViewTransition = (update) => {
          const transition = real(update);
          resolve(transition);
          return transition;
        };
      }),
    });
  });
  await options.act();
  const start = await page.evaluate(async () => {
    const transition = await (
      window as unknown as { startedTransition: Promise<ViewTransition | undefined> }
    ).startedTransition;
    if (transition === undefined) return undefined;
    await transition.ready;
    const effects = document.getAnimations().map((a) => a.effect as KeyframeEffect);
    const group = effects.find((e) => e.pseudoElement === "::view-transition-group(photo)");
    const frames = group?.getKeyframes() ?? [];
    const [first, last] = [frames.at(0), frames.at(-1)];
    const old = document
      .getAnimations()
      .find((a) => (a.effect as KeyframeEffect).pseudoElement === "::view-transition-old(photo)");
    const tileCopy = getComputedStyle(document.documentElement, "::view-transition-new(photo)");
    const openTileCopy = getComputedStyle(document.documentElement, "::view-transition-old(photo)");
    return {
      width: parseFloat(String(first?.width)),
      height: parseFloat(String(first?.height)),
      endRatio: parseFloat(String(last?.width)) / parseFloat(String(last?.height)),
      tileCopy: tileCopy.display,
      openTileCopy: openTileCopy.display,
      oldAnimation: (old as CSSAnimation | undefined)?.animationName ?? "",
    };
  });
  if (start === undefined) throw new Error("no view transition started");
  return start;
}

/** Closes the viewer by its own close button, and measures the moving picture. */
export function closeFrom(page: Page): Promise<ClosingStart> {
  return measureStart(page, {
    act: () =>
      page
        .locator("[data-lightbox]")
        .getByRole("button", { name: copyText("lightbox.close") })
        .click({ timeout: 5000 }),
  });
}
