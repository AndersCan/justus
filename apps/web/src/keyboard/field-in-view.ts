/** More than the iPhone's home bar, less than the bar that is left with a hardware keyboard. */
const KEYBOARD_MIN_PX = 50;

const FIELDS = "textarea, input:not([type=checkbox], [type=radio], [type=range], [type=file])";

/** The iPhone app counts the on-screen keyboard as bottom safe area and scrolls nothing for it. So the field in use is
 * brought above the keyboard here, when it opens and when another field gets focus. Where nothing is counted, such as on
 * Android, where the page itself gets shorter, this does nothing. */
export function keepFieldInView(): void {
  const covered = document.body.appendChild(document.createElement("div"));
  covered.className =
    "pointer-events-none invisible fixed bottom-0 left-0 w-0 h-[env(safe-area-inset-bottom)]";

  function showField(): void {
    const field = document.activeElement;
    if (covered.offsetHeight < KEYBOARD_MIN_PX || !field?.matches(FIELDS)) return;
    // On a page as the web view itself does it. A sheet shows as much of itself as it can.
    field.scrollIntoView({ block: field.closest("dialog") === null ? "center" : "nearest" });
  }

  /** An iPhone would scroll the page to put the field in the middle of the screen, as if nothing were covered. WebKit
   * reports a focus by itself after `focus` and before `focusin`. iOS 26 goes by the first report, iOS 27 by the last one
   * before it draws. When the app comes back with its keyboard open there is no `focusin`, only the next frame. */
  function onFocus(event: FocusEvent): void {
    const { target } = event;
    if (!(target instanceof HTMLElement) || !target.matches(FIELDS)) return;
    target.focus({ preventScroll: true });
    requestAnimationFrame(() => {
      if (document.activeElement === target) target.focus({ preventScroll: true });
    });
    showField();
  }

  new ResizeObserver(showField).observe(covered);
  document.addEventListener("focus", onFocus, { capture: true });
  document.addEventListener("focusin", onFocus);
}
