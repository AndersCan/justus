import { keepAboveKeyboard } from "./above-keyboard";
import { sheetDrag } from "./sheet-drag";

/** How long a closed sheet looks after the focus it gave back. */
const FOCUS_CARE_MS = 5000;

/** Focus `el`. A disabled button cannot take or keep focus, and a reload can disable one for a moment, so for 5 s it gets
 * focus whenever it is enabled again, unless focus has gone elsewhere. */
function focusWhenEnabled(el: Element | undefined) {
  if (!(el instanceof HTMLElement) || !el.isConnected) return;
  if (!(el instanceof HTMLButtonElement)) {
    el.focus();
    return;
  }
  if (!el.disabled) el.focus();
  const watch = new MutationObserver(() => {
    if (!el.isConnected || el.disabled) return;
    if (document.activeElement === document.body || document.activeElement === null) el.focus();
  });
  watch.observe(el, { attributes: true, attributeFilter: ["disabled"] });
  setTimeout(() => watch.disconnect(), FOCUS_CARE_MS);
}

/** A sheet as a native modal dialog, kept above the on-screen keyboard. One per sheet module, never one per render:
 *   html`<dialog class="ui-sheet-dialog" ${ref(sheetModal)}><div class="justus-sheet ui-sheet">…</div></dialog>`
 * `data-dismiss`: the button that Escape, an outside tap and a swipe press; none or disabled: no dismissal.
 * `autofocus`: focused on open. `returnFocus`: focused on close, else the opener. */
export function modalDialog(returnFocus?: () => Element | undefined): (el?: Element) => void {
  let current: HTMLDialogElement | undefined;
  let opener: HTMLElement | undefined;
  let stopKeyboardCare: (() => void) | undefined;
  let pressStartedOnDialog = false;

  /** The button that dismisses the sheet; undefined when it cannot be dismissed now. */
  function dismissButton(dialog: HTMLDialogElement): HTMLButtonElement | undefined {
    const button = dialog.querySelector("[data-dismiss]");
    return button instanceof HTMLButtonElement && !button.disabled ? button : undefined;
  }

  /** False when the sheet cannot be dismissed now. */
  function dismiss(dialog: HTMLDialogElement): boolean {
    const button = dismissButton(dialog);
    if (button === undefined) return false;
    button.click();
    return true;
  }

  function onCancel(e: Event) {
    e.preventDefault();
    if (e.currentTarget instanceof HTMLDialogElement) dismiss(e.currentTarget);
  }
  /** The browser can close a dialog without asking first. The sheet is told, or it would count as open with nothing on screen, and its opener would do nothing. */
  function onClose(e: Event) {
    const dialog = e.currentTarget;
    if (!(dialog instanceof HTMLDialogElement) || dialog !== current || dialog.open) return;
    // The sheet took itself off the page.
    if (!dialog.isConnected) return;
    // A dismissed sheet stays closed: the app takes it off the page, perhaps only a moment later.
    if (!dismiss(dialog)) open(dialog);
  }
  function onPointerDown(e: Event) {
    pressStartedOnDialog = e.target === e.currentTarget;
  }
  function onClick(e: Event) {
    const started = pressStartedOnDialog;
    pressStartedOnDialog = false;
    if (started && e.target === e.currentTarget && e.currentTarget instanceof HTMLDialogElement) {
      dismiss(e.currentTarget);
    }
  }

  function open(dialog: HTMLDialogElement) {
    if (current !== dialog || !dialog.isConnected || dialog.open) return;
    dialog.showModal();
    // A toast shown just before would lie behind the sheet.
    const toasts = document.querySelector("[data-toast-host]");
    if (toasts) dialog.appendChild(toasts);
    // Browsers focus it already; happy-dom does not.
    const first = dialog.querySelector("[autofocus]");
    if (first instanceof HTMLElement && !dialog.contains(document.activeElement)) first.focus();
  }

  function close(dialog: HTMLDialogElement) {
    // Toasts shown in the sheet stay on screen after it goes.
    const toasts = dialog.querySelector("[data-toast-host]");
    if (toasts) document.body.appendChild(toasts);
    if (dialog.open) dialog.close();
    const back = returnFocus?.() ?? opener;
    queueMicrotask(() => focusWhenEnabled(back));
  }

  return (el) => {
    if (el === undefined) {
      const closing = current;
      current = undefined;
      stopKeyboardCare?.();
      if (closing) close(closing);
      return;
    }
    if (!(el instanceof HTMLDialogElement) || el === current) return;
    current = el;
    stopKeyboardCare?.();
    stopKeyboardCare = keepAboveKeyboard(el, {
      area: window.visualViewport ?? undefined,
      pageHeight: () => document.documentElement.clientHeight,
    });
    const active = document.activeElement;
    opener = active instanceof HTMLElement && active !== document.body ? active : undefined;
    el.addEventListener("cancel", onCancel);
    el.addEventListener("close", onClose);
    el.addEventListener("pointerdown", onPointerDown);
    el.addEventListener("click", onClick);
    sheetDrag(el, {
      canDismiss: () => dismissButton(el) !== undefined,
      dismiss: () => void dismiss(el),
      now: () => performance.now(),
    });
    // lit hands over the element before it is in the page.
    queueMicrotask(() => open(el));
  };
}
