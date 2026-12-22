/** Pinch zoom of the whole page, as the visual viewport reports it. */

const ZOOM_THRESHOLD = 1.01;
const ZOOM_LIMIT = "maximum-scale=1";

type ZoomViewport = { scale: number };
type WatchedViewport = EventTarget & ZoomViewport;

export interface ResetPageZoomOptions {
  doc: Document;
  nextFrame?: (callback: () => void) => void;
}

// The viewport content to restore once the forced zoom limit is lifted. Set while a restore is pending.
let savedViewportContent: string | undefined;

export function isPageZoomed(viewport: ZoomViewport | undefined): boolean {
  if (viewport === undefined) return false;
  return viewport.scale > ZOOM_THRESHOLD;
}

/** Keeps `data-page-zoomed` on `root` in step with the visual viewport, for the app's lifetime. */
export function watchPageZoom(viewport: WatchedViewport | undefined, root: HTMLElement): void {
  if (viewport === undefined) return;
  viewport.addEventListener("resize", () => {
    root.toggleAttribute("data-page-zoomed", isPageZoomed(viewport));
  });
}

/**
 * Stops the page from staying zoomed after a photo closes: a `maximum-scale=1` limit
 * snaps the zoom back, then the viewport content is restored after two frames.
 */
export function resetPageZoom(
  viewport: ZoomViewport | undefined,
  options: ResetPageZoomOptions,
): void {
  if (!isPageZoomed(viewport)) return;
  // A restore is still pending: the meta already holds the limit, so saving it again would lose the original.
  if (savedViewportContent !== undefined) return;
  const meta = options.doc.querySelector("meta[name=viewport]");
  if (meta === null) return;
  const nextFrame = options.nextFrame ?? ((callback) => requestAnimationFrame(callback));
  const original = meta.getAttribute("content") ?? "";
  savedViewportContent = original;
  meta.setAttribute("content", [original, ZOOM_LIMIT].join(", "));
  nextFrame(() =>
    nextFrame(() => {
      meta.setAttribute("content", original);
      savedViewportContent = undefined;
    }),
  );
}
