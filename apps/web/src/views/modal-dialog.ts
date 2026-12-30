import { keepAboveKeyboard } from "./above-keyboard";
import { isScrolledPageStill, keepPageStill, letPageMove } from "../still-page/still-page";
import { sheetDrag } from "./sheet-drag";

/** How long a closed sheet looks after the focus it gave back. */
const FOCUS_CARE_MS = 5000;

/** A press this soon after a sheet opens is the second tap of a double tap: it lands on the page the sheet came over,
 * and on the new backdrop it would close the sheet at once. */
const DOUBLE_TAP_MS = 300;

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

interface StepCare {
  stop(): void;
}

/** When a sheet goes to its next step, the button that was pressed goes and focus falls out of the sheet: a screen
 * reader hears nothing of the step, and a keyboard starts at the top again. Focus goes to the heading then, or to the
 * way out in a sheet without one. A control that is still there keeps it, and so does what the sheet focuses itself. */
function keepFocusInSteps(dialog: HTMLDialogElement): StepCare {
  let focused: Element | undefined;
  function onFocusIn(event: Event) {
    focused = event.target instanceof Element ? event.target : undefined;
  }
  function onStep() {
    const isGone = focused !== undefined && !dialog.contains(focused);
    if (!dialog.open || !isGone) return;
    const { activeElement } = document;
    const isElsewhere = activeElement !== null && activeElement !== document.body;
    // Such as in a dialog above: once that is gone, the next step still has to bring focus back.
    if (isElsewhere) return;
    focused = undefined;
    const target = dialog.querySelector("h1, h2, h3") ?? dialog.querySelector("[data-dismiss]");
    if (!(target instanceof HTMLElement)) return;
    if (!(target instanceof HTMLButtonElement)) {
      target.tabIndex = -1;
      // Nothing happens on a press here, so no ring.
      target.style.outline = "none";
    }
    target.focus({ preventScroll: true });
  }
  dialog.addEventListener("focusin", onFocusIn);
  const watch = new MutationObserver(onStep);
  watch.observe(dialog, { childList: true, subtree: true });
  return {
    stop() {
      watch.disconnect();
      dialog.removeEventListener("focusin", onFocusIn);
    },
  };
}

/** A sheet as a native modal dialog, kept above the on-screen keyboard. One per sheet module:
 *   html`<dialog class="ui-sheet-dialog" ${ref(sheetModal)}><div class="justus-sheet ui-sheet">…</div></dialog>`
 * `data-dismiss`: the button that Escape, an outside tap and a swipe press; none or disabled: no dismissal.
 * `autofocus`: focused on open. `returnFocus`: focused on close, else the opener. */
export function modalDialog(returnFocus?: () => Element | undefined): (el?: Element) => void {
  let current: HTMLDialogElement | undefined;
  let opener: HTMLElement | undefined;
  let stopKeyboardCare: (() => void) | undefined;
  let stepCare: StepCare | undefined;
  let pressStartedOnDialog = false;
  /** When the sheet was last shown, on the `performance.now()` clock that event times use. */
  let shownAt = -Infinity;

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
    const isSecondTap = e.timeStamp - shownAt < DOUBLE_TAP_MS;
    pressStartedOnDialog = e.target === e.currentTarget && !isSecondTap;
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
    shownAt = performance.now();
    // A toast shown just before would lie behind the sheet.
    const toasts = document.querySelector("[data-toast-host]");
    if (toasts) dialog.appendChild(toasts);
    const first = dialog.querySelector("[autofocus]");
    if (!(first instanceof HTMLElement)) return;
    /** The browser gave it focus, and an iPhone would now scroll to it from where the page was: the sheet would come too
     * high and jump. Asked again before anything is drawn, it does not scroll. */
    if (isScrolledPageStill()) first.focus({ preventScroll: true });
    // Browsers focus it already; happy-dom does not.
    else if (!dialog.contains(document.activeElement)) first.focus();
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
      stepCare?.stop();
      if (closing) {
        letPageMove(closing);
        close(closing);
      }
      return;
    }
    if (!(el instanceof HTMLDialogElement) || el === current) return;
    current = el;
    keepPageStill(el);
    stopKeyboardCare = keepAboveKeyboard(el, {
      area: window.visualViewport ?? undefined,
      pageHeight: () => document.documentElement.clientHeight,
    });
    stepCare = keepFocusInSteps(el);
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
