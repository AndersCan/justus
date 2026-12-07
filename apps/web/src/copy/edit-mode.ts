import { editableIds, type EditCatalogue } from "./edit-lookup";
import en from "./en.json";
import { isRecord } from "../../is-copy-edits";
import { isToggleKey, type KeyPress } from "./toggle-key";

/**
 * Dev-only copy editor (`pnpm dev:copy`). Alt+E turns it on; a click on a
 * sentence makes it editable in place; Enter saves it through the dev server
 * (`/__copy-edits`), Escape cancels. main.ts loads this module only when
 * VITE_COPY_EDIT=1 in dev, so no build contains it.
 *
 * Every decision is a pure function below and has a colocated unit test. The
 * DOM code only reads the element, calls the decision and applies its result.
 */
const ENDPOINT = "/__copy-edits";
const BANNER_ID = "copy-edit-banner";
const BANNER_TEXT =
  "Editing text: click a sentence, type, Enter saves, Escape cancels. Alt+E leaves edit mode.";
const TEXT_NODE = 3; // Node.TEXT_NODE, spelled out so the decisions run in node tests

/** Anything that can answer whether a node sits inside it (an element, or a test double). */
export interface Containing {
  contains(node: unknown): boolean;
}

export interface Editing<T extends Containing = Containing> {
  element: T;
  id: string;
  original: string;
}

/** What one input does. `typing` lets the key through; `swallow` stops it without acting. */
export type Action<T extends Containing = Containing> =
  | { do: "typing" }
  | { do: "swallow" }
  | { do: "pass" }
  | { do: "start" }
  | { do: "hold" }
  | { do: "save"; edit: Editing<T> }
  | { do: "cancel"; edit: Editing<T> };

export interface EditState<T extends Containing> {
  edit: Editing<T> | undefined;
  saving: boolean;
}

/** Why a click cannot start an edit, or undefined when it can. */
export function refusalFor(count: number): string | undefined {
  if (count === 0) {
    return "Not editable here: only plain sentences from the copy catalogue can be edited.";
  }
  if (count > 1) return `This text is shared by ${count} copy ids; edit it in the copy review.`;
  return undefined;
}

/** Which id a clicked text saves under, or why it cannot be edited. */
export function startEdit(
  input: { text: string; spanId?: string },
  catalogue: EditCatalogue,
): { do: "refuse"; message: string } | { do: "open"; id: string } {
  const ids = editableIds(input.text, { catalogue, spanId: input.spanId });
  const refusal = refusalFor(ids.length);
  if (refusal !== undefined) return { do: "refuse", message: refusal };
  const [id] = ids;
  return { do: "open", id };
}

/** Whether a finished edit changes the file: an unchanged text is a cancel, not a save. */
export function textPlan(original: string, text: string): "unchanged" | "post" {
  return text === original.trim() ? "unchanged" : "post";
}

interface SaveFailure {
  reason: number | string;
  body?: unknown;
}

/** What the banner says when a save fails; the text stays in edit so the person can retry. */
export function saveFailure(options: SaveFailure): string {
  const { reason, body } = options;
  const named = isRecord(body) && typeof body.error === "string" ? body.error : reason;
  return `Not saved (${named}). Fix the text and press Enter, or Escape.`;
}

export type SaveOutcome = { do: "ignore" } | { do: "saved" } | { do: "failed"; message: string };

/**
 * What a finished save does. A save whose edit was cancelled or replaced
 * meanwhile is ignored; a missing response is a network failure.
 */
export function saveOutcome<T extends Containing>(
  state: { current: Editing<T> | undefined; captured: Editing<T> },
  response: { ok: boolean; status: number } | undefined,
  body: unknown,
): SaveOutcome {
  if (state.current !== state.captured) return { do: "ignore" };
  if (response === undefined) return { do: "failed", message: saveFailure({ reason: "network error" }) };
  if (!response.ok) {
    return { do: "failed", message: saveFailure({ reason: response.status, body }) };
  }
  return { do: "saved" };
}

/** A key press inside an open edit: Enter saves, Escape cancels, and neither acts while a save is in flight. */
export function keyAction<T extends Containing>(key: string, state: EditState<T>): Action<T> {
  if (key !== "Enter" && key !== "Escape") return { do: "typing" };
  const { edit, saving } = state;
  if (edit === undefined || saving) return { do: "swallow" };
  if (key === "Enter") return { do: "save", edit };
  return { do: "cancel", edit };
}

/** A click: inside the banner or the open text it passes (the caret moves); outside, it starts or cancels an edit. */
export function clickAction<T extends Containing>(
  state: EditState<T> & { target: unknown; banner: Containing | undefined },
): Action<T> {
  const { banner, target, edit, saving } = state;
  if (banner === undefined) return { do: "pass" };
  if (banner.contains(target)) return { do: "pass" };
  if (edit !== undefined && edit.element.contains(target)) return { do: "pass" };
  if (edit === undefined) return { do: "start" };
  if (saving) return { do: "hold" };
  return { do: "cancel", edit };
}

/** Leaving edit mode (Alt+E again, or a cancel) ends an open edit unless its save is in flight. */
export function leaveAction<T extends Containing>(state: EditState<T>): Action<T> {
  const { edit, saving } = state;
  if (edit === undefined || saving) return { do: "typing" };
  return { do: "cancel", edit };
}

/** An Alt+E press: the first one turns edit mode on, the next turns it off. */
export function toggleAction(press: KeyPress, banner: unknown): "ignore" | "show" | "hide" {
  if (!isToggleKey(press)) return "ignore";
  return banner === undefined ? "show" : "hide";
}

/** Presses made before this module loaded: an odd count leaves edit mode on. */
export function startsOn(earlyPresses: number): boolean {
  return earlyPresses % 2 === 1;
}

/** The banner's text node is the first child text; replaced text keeps framework markers beside it. */
export function isTextNode(nodeType: number): boolean {
  return nodeType === TEXT_NODE;
}

/** Writes the banner text, or `scratch` when no banner exists; same DOM either way. */
export function bannerFor(next: boolean): "show" | "hide" {
  return next ? "show" : "hide";
}

function swallowed(press: KeyPress): boolean {
  return press.code === "Enter";
}

/** `openNow` is true when Alt+E was pressed before this module loaded (main.ts counts those presses). */
export function startEditMode(earlyPresses = 0): void {
  const catalogue: EditCatalogue = structuredClone(en);
  const scratch = document.createElement("div");
  let banner: HTMLElement | undefined;
  let editing: Editing<HTMLElement> | undefined;
  let saving = false;

  function say(message: string): void {
    (banner ?? scratch).textContent = message;
  }

  /** Replaces the words of `element` in its text node, so the framework's markers around it stay valid. */
  function setText(element: HTMLElement, text: string): void {
    const texts = Array.from(element.childNodes).filter((node) => isTextNode(node.nodeType));
    const first = texts[0] ?? element.appendChild(document.createTextNode(""));
    first.textContent = text;
    for (const node of texts.slice(1)) node.remove();
  }

  function finish(edit: Editing<HTMLElement>): void {
    const { element } = edit;
    element.removeAttribute("contenteditable");
    element.removeAttribute("data-copy-editing");
    element.removeEventListener("keydown", onKey);
    element.blur();
    editing = undefined;
  }

  function cancel(edit: Editing<HTMLElement>): void {
    setText(edit.element, edit.original);
    finish(edit);
    say("Edit cancelled: the text is unchanged.");
  }

  function apply(action: Action<HTMLElement>): void {
    switch (action.do) {
      case "cancel":
        cancel(action.edit);
        break;
      case "save":
        void save(action.edit);
        break;
      case "start":
        break;
      default:
        break;
    }
  }

  async function save(edit: Editing<HTMLElement>): Promise<void> {
    const { element, id } = edit;
    const text = (element.textContent ?? "").trim();
    if (textPlan(edit.original, text) === "unchanged") {
      cancel(edit);
      return;
    }
    saving = true;
    const response = await fetch(ENDPOINT, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ ids: [id], text }),
    }).catch(() => undefined);
    const body: unknown = await response?.json().catch(() => undefined);
    saving = false;
    const outcome = saveOutcome({ current: editing, captured: edit }, response, body);
    switch (outcome.do) {
      case "failed":
        say(outcome.message);
        break;
      case "saved":
        setText(element, text);
        catalogue[id] = { text };
        element.setAttribute("data-copy-edited", "");
        finish(edit);
        say(`Saved ${id}: "${text}". Reload the page to see it everywhere.`);
        break;
      default:
        break;
    }
  }

  function onKey(event: KeyboardEvent): void {
    event.stopPropagation();
    const action = keyAction(event.key, { edit: editing, saving });
    switch (action.do) {
      case "typing":
        break;
      case "swallow":
        event.preventDefault();
        break;
      case "save":
      case "cancel":
        event.preventDefault();
        apply(action);
        break;
      default:
        break;
    }
  }

  function start(target: HTMLElement): void {
    const span = target.closest<HTMLElement>("[data-copy-id]");
    const element = span ?? target;
    const text = element.textContent ?? "";
    const plan = startEdit({ text, spanId: span?.getAttribute("data-copy-id") ?? undefined }, catalogue);
    switch (plan.do) {
      case "refuse":
        say(plan.message);
        break;
      case "open":
        open({ element, id: plan.id, original: text });
        break;
      default:
        break;
    }
  }

  function open(edit: Editing<HTMLElement>): void {
    editing = edit;
    const { element, id } = edit;
    element.setAttribute("contenteditable", "true");
    element.setAttribute("data-copy-editing", "");
    element.addEventListener("keydown", onKey);
    element.focus();
    const range = document.createRange();
    range.selectNodeContents(element);
    const selection = window.getSelection();
    selection?.removeAllRanges();
    selection?.addRange(range);
    say(`Editing ${id}. Enter saves, Escape cancels.`);
  }

  function onClick(event: MouseEvent): void {
    const action = clickAction({ banner, target: event.target, edit: editing, saving });
    switch (action.do) {
      case "pass":
        break;
      case "hold":
        event.preventDefault();
        event.stopPropagation();
        break;
      default:
        event.preventDefault();
        event.stopPropagation();
        if (action.do === "start" && event.target instanceof HTMLElement) start(event.target);
        else apply(action);
        break;
    }
  }

  function setEditMode(next: boolean): void {
    apply(leaveAction({ edit: editing, saving }));
    document.documentElement.toggleAttribute("data-copy-editing", next);
    banner?.remove();
    switch (bannerFor(next)) {
      case "show": {
        banner = document.createElement("div");
        banner.id = BANNER_ID;
        banner.setAttribute("role", "status");
        banner.textContent = BANNER_TEXT;
        document.body.append(banner);
        break;
      }
      case "hide":
        banner = undefined;
        break;
    }
  }

  window.addEventListener(
    "keydown",
    (event) => {
      const action = toggleAction(event, banner);
      if (action === "ignore") return;
      event.preventDefault();
      event.stopPropagation();
      setEditMode(action === "show");
    },
    true,
  );
  document.addEventListener("click", onClick, true);
  setEditMode(startsOn(earlyPresses));
}
