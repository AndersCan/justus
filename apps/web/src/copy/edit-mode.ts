import { editableIds, type EditCatalogue } from "./edit-lookup";
import { isToggleKey, type KeyPress } from "./toggle-key";
import en from "./en.json";
import { isRecord } from "../../is-copy-edits";

/**
 * Dev-only copy editor (`pnpm dev:copy`). Alt+E turns it on; a click on a
 * sentence makes it editable in place; Enter saves it through the dev server
 * (`/__copy-edits`), Escape cancels. main.ts loads this module only when
 * VITE_COPY_EDIT=1 in dev, so no build contains it. The decisions are the
 * pure functions below; the DOM code reads the page, asks them, and applies.
 */
const ENDPOINT = "/__copy-edits";
const BANNER_TEXT =
  "Editing text: click a sentence, type, Enter saves, Escape cancels. Alt+E leaves edit mode.";

export type EditChoice = { open: string } | { refuse: string };

/** The id a clicked text is saved under, when exactly one owns it; else why it cannot be edited. */
export function chooseId(ids: string[]): EditChoice {
  const [id, ...more] = ids;
  if (id === undefined) {
    return {
      refuse: "Not editable here: only plain sentences from the copy catalogue can be edited.",
    };
  }
  if (more.length > 0) {
    return { refuse: `This text is shared by ${ids.length} copy ids; edit it in the copy review.` };
  }
  return { open: id };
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

export interface SaveAnswer {
  response: { ok: boolean; status: number } | undefined;
  body: unknown;
}

/** The failure message for a finished save, or undefined when it saved. No response is a network error. */
export function saveError(options: SaveAnswer): string | undefined {
  const { response, body } = options;
  if (response === undefined) return saveFailure({ reason: "network error" });
  if (!response.ok) return saveFailure({ reason: response.status, body });
  return undefined;
}

export interface Typed {
  original: string;
  typed: string;
}

/** Enter with unchanged words is a cancel, not a save. */
export function isChanged(options: Typed): boolean {
  return options.typed.trim() !== options.original.trim();
}

export type KeyAction = "type" | "ignore" | "save" | "cancel";

/** A key inside an open edit: Enter saves, Escape cancels, neither acts while a save is in flight. */
export interface SaveState {
  saving: boolean;
}

export function keyAction(key: string, options: SaveState): KeyAction {
  if (key !== "Enter" && key !== "Escape") return "type";
  if (options.saving) return "ignore";
  return key === "Enter" ? "save" : "cancel";
}

export interface ClickState {
  active: boolean;
  /** The click landed in the banner or in the text being edited (the caret moves). */
  inside: boolean;
  editing: boolean;
  saving: boolean;
}

export type ClickAction = "pass" | "hold" | "start" | "cancel";

/** A click in edit mode starts an edit, or ends the open one; nothing changes while a save is in flight. */
export function clickAction(state: ClickState): ClickAction {
  if (!state.active || state.inside) return "pass";
  if (!state.editing) return "start";
  return state.saving ? "hold" : "cancel";
}

export type ToggleAction = "ignore" | "hold" | "show" | "hide";

/** Alt+E turns edit mode on or off; while a save is in flight it is held. */
export interface ToggleState {
  active: boolean;
  saving: boolean;
}

export function toggleAction(press: KeyPress, state: ToggleState): ToggleAction {
  if (!isToggleKey(press)) return "ignore";
  if (state.saving) return "hold";
  return state.active ? "hide" : "show";
}

/** Alt+E presses made before this module loaded (main.ts counts them): an odd count starts it on. */
export function startsOn(earlyPresses: number): boolean {
  return earlyPresses % 2 === 1;
}

interface Editing {
  element: HTMLElement;
  id: string;
  original: string;
}

interface Message {
  message: string;
}

interface KeyInEdit {
  event: KeyboardEvent;
  edit: Editing;
}

function textNodes(element: HTMLElement): Text[] {
  return Array.from(element.childNodes).filter((node): node is Text => node instanceof Text);
}

interface Words {
  element: HTMLElement;
  text: string;
}

/** Writes the words into the element's text node, so the render markers around it stay. */
function setText(options: Words): void {
  const { element, text } = options;
  const [first = element.appendChild(document.createTextNode("")), ...rest] = textNodes(element);
  first.data = text;
  for (const node of rest) node.remove();
}

function stop(event: Event): void {
  event.preventDefault();
  event.stopPropagation();
}

export interface EditModeOptions {
  /** Alt+E presses made before this module loaded. */
  earlyPresses: number;
  /** Sends a save to the dev server; main.ts passes the window's fetch. */
  fetch: typeof fetch;
}

/** Starts listening for Alt+E; the returned function removes every listener. */
export function startEditMode(options: EditModeOptions): () => void {
  const listening = new AbortController();
  const { signal } = listening;
  const catalogue: EditCatalogue = structuredClone(en);
  const banner = document.createElement("div");
  banner.id = "copy-edit-banner";
  banner.setAttribute("role", "status");
  let editing: Editing | undefined;
  let saving = false;

  function finish(edit: Editing, done: Message): void {
    edit.element.removeAttribute("contenteditable");
    edit.element.removeAttribute("data-copy-editing");
    edit.element.removeEventListener("keydown", onKey);
    edit.element.blur();
    editing = undefined;
    banner.textContent = done.message;
  }

  function cancel(edit: Editing): void {
    setText({ element: edit.element, text: edit.original });
    finish(edit, { message: "Edit cancelled: the text is unchanged." });
  }

  async function save(edit: Editing): Promise<void> {
    const { element, id, original } = edit;
    const text = (element.textContent ?? "").trim();
    if (!isChanged({ original, typed: text })) return cancel(edit);
    saving = true;
    const response = await options
      .fetch(ENDPOINT, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ ids: [id], text }),
      })
      .catch(() => undefined);
    const body: unknown = await response?.json().catch(() => undefined);
    saving = false;
    const error = saveError({ response, body });
    if (error !== undefined) {
      banner.textContent = error;
      return;
    }
    setText({ element, text });
    catalogue[id] = { text };
    element.setAttribute("data-copy-edited", "");
    finish(edit, { message: `Saved ${id}: "${text}". Reload the page to see it everywhere.` });
  }

  const onKeyAction: Record<KeyAction, (key: KeyInEdit) => void> = {
    type: () => undefined,
    ignore: (key) => key.event.preventDefault(),
    save: (key) => {
      key.event.preventDefault();
      void save(key.edit);
    },
    cancel: (key) => {
      key.event.preventDefault();
      cancel(key.edit);
    },
  };

  function onKey(event: KeyboardEvent): void {
    event.stopPropagation();
    if (editing) onKeyAction[keyAction(event.key, { saving })]({ event, edit: editing });
  }

  function open(edit: Editing): void {
    editing = edit;
    const { element, id } = edit;
    element.setAttribute("contenteditable", "true");
    element.setAttribute("data-copy-editing", "");
    element.addEventListener("keydown", onKey);
    element.focus();
    // Select only the words: typing over the render markers beside them would delete them.
    const [words = element] = textNodes(element);
    const range = document.createRange();
    range.selectNodeContents(words);
    window.getSelection()?.removeAllRanges();
    window.getSelection()?.addRange(range);
    banner.textContent = `Editing ${id}. Enter saves, Escape cancels.`;
  }

  function start(target: HTMLElement): void {
    const span = target.closest<HTMLElement>("[data-copy-id]");
    const element = span ?? target;
    const original = element.textContent ?? "";
    const ids = editableIds(original, {
      catalogue,
      spanId: span?.getAttribute("data-copy-id") ?? undefined,
    });
    const choice = chooseId(ids);
    if ("refuse" in choice) banner.textContent = choice.refuse;
    else open({ element, id: choice.open, original });
  }

  const onClickAction: Record<ClickAction, (event: MouseEvent) => void> = {
    pass: () => undefined,
    hold: stop,
    start: (event) => {
      stop(event);
      if (event.target instanceof HTMLElement) start(event.target);
    },
    cancel: (event) => {
      stop(event);
      if (editing) cancel(editing);
    },
  };

  function onClick(event: MouseEvent): void {
    const { target } = event;
    const inside =
      target instanceof Node &&
      (banner.contains(target) || editing?.element.contains(target) === true);
    const state = { active: banner.isConnected, inside, editing: editing !== undefined, saving };
    onClickAction[clickAction(state)](event);
  }

  function setEditMode(active: boolean): void {
    if (editing) cancel(editing);
    document.documentElement.toggleAttribute("data-copy-editing", active);
    banner.textContent = BANNER_TEXT;
    if (active) document.body.append(banner);
    else banner.remove();
  }

  const onToggleAction: Record<ToggleAction, (event: KeyboardEvent) => void> = {
    ignore: () => undefined,
    hold: stop,
    show: (event) => {
      stop(event);
      setEditMode(true);
    },
    hide: (event) => {
      stop(event);
      setEditMode(false);
    },
  };

  window.addEventListener(
    "keydown",
    (event) => onToggleAction[toggleAction(event, { active: banner.isConnected, saving })](event),
    { capture: true, signal },
  );
  document.addEventListener("click", onClick, { capture: true, signal });
  if (startsOn(options.earlyPresses)) setEditMode(true);
  return () => {
    setEditMode(false);
    listening.abort();
  };
}
