import type { Page } from "@playwright/test";
import { copyText } from "./copy.ts";

/** How the open picture starts to shrink into its tile. */
export interface ClosingStart {
  width: number;
  height: number;
  /** The `display` of the tile's own copy, which would show the picture twice. */
  tileCopy: string;
}

/** Closes the viewer, and measures the moving picture at its first frame. */
export function closeFrom(page: Page): Promise<ClosingStart> {
  return page.evaluate(async (closeLabel) => {
    const real = document.startViewTransition.bind(document);
    const started = new Promise<ViewTransition>((resolve) => {
      document.startViewTransition = (update) => {
        const transition = real(update);
        resolve(transition);
        return transition;
      };
    });
    document.querySelector<HTMLElement>(`[aria-label="${closeLabel}"]`)?.click();
    await (
      await started
    ).ready;
    const effects = document.getAnimations().map((a) => a.effect as KeyframeEffect);
    const group = effects.find((e) => e.pseudoElement === "::view-transition-group(photo)");
    const [first] = group?.getKeyframes() ?? [];
    const tileCopy = getComputedStyle(document.documentElement, "::view-transition-new(photo)");
    return {
      width: parseFloat(String(first?.width)),
      height: parseFloat(String(first?.height)),
      tileCopy: tileCopy.display,
    };
  }, copyText("add_friend_sheet.close"));
}
