import "./above-keyboard.css";

type VisibleArea = EventTarget & Pick<VisualViewport, "height" | "offsetTop" | "scale">;

interface KeepAboveKeyboardOptions {
  /** The part of the page on screen. Unset in a browser that does not tell. */
  area: VisibleArea | undefined;
  /** The height of the page with no keyboard. */
  pageHeight: () => number;
}

/** Less than this is a browser's own bar or a safe area; a phone's keyboard is far taller. */
const KEYBOARD_MIN_PX = 100;

/** The keyboard covers the page without making it smaller, so the dialog takes the size and place of
 * what is still visible. `--under-keyboard` tells its styles how far the sheet's surface goes on below that: an iPhone
 * shows what is behind the bar above the keys, and counts that bar as keyboard. `data-above-keyboard` is there while the
 * keyboard is open. Returns the function that stops it. */
export function keepAboveKeyboard(
  dialog: HTMLDialogElement,
  options: KeepAboveKeyboardOptions,
): () => void {
  const { area, pageHeight } = options;
  if (area === undefined) return () => {};
  const visible = area;

  /** A pinch zoom shows less of the page too, but by its scale. */
  function isKeyboardOpen(): boolean {
    return pageHeight() - visible.height * visible.scale > KEYBOARD_MIN_PX;
  }
  function place(): void {
    const isOpen = isKeyboardOpen();
    dialog.style.top = isOpen ? `${visible.offsetTop}px` : "";
    dialog.style.height = isOpen ? `${visible.height}px` : "";
    dialog.toggleAttribute("data-above-keyboard", isOpen);
    const covered = pageHeight() - visible.height;
    dialog.style.setProperty("--under-keyboard", isOpen ? `${covered}px` : "");
  }
  /** A sheet taller than the space left scrolls, and its field may be out of sight. */
  function placeAndShowField(): void {
    place();
    if (isKeyboardOpen()) dialog.querySelector(":focus")?.scrollIntoView({ block: "nearest" });
  }

  place();
  visible.addEventListener("resize", placeAndShowField);
  // An iPhone moves the visible part over the page while the keyboard is open.
  visible.addEventListener("scroll", place);
  return () => {
    visible.removeEventListener("resize", placeAndShowField);
    visible.removeEventListener("scroll", place);
  };
}
