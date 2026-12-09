import {
  type Area,
  BANNER_TEXT,
  chooseIds,
  commitOutcome,
  isSaved,
  type KeyAction,
  keyAction,
  MESSAGE_MS,
  MESSAGES,
  type PointerAction,
  pointerAction,
  REFUSAL_MS,
  saveMessage,
  type ToggleAction,
  toggleAction,
} from "./edit-decisions";
import { editableIds, type EditCatalogue } from "./edit-lookup";
import en from "./en.json";

/**
 * Dev-only copy editor (`pnpm dev:copy`). Alt+E turns it on; a click on a
 * sentence makes it editable in place; Enter saves it through the dev server
 * (`/__copy-edits`), Escape or leaving the text cancels. main.ts loads this
 * module only when VITE_COPY_EDIT=1 in dev, so no build contains it. The
 * decisions live in edit-decisions.ts; this file applies them to the page.
 */
const ENDPOINT = "/__copy-edits";
const POINTER_EVENTS = ["click", "pointerdown", "mousedown", "auxclick", "submit"] as const;

interface Editing {
  element: HTMLElement;
  ids: string[];
  original: string;
}

interface KeyInEdit {
  event: KeyboardEvent;
  edit: Editing;
}

interface Message {
  text: string;
  ms: number;
}

function textNodes(element: HTMLElement): Text[] {
  return Array.from(element.childNodes).filter((node): node is Text => node instanceof Text);
}

interface Words {
  element: HTMLElement;
  text: string;
}

/** Writes the words into the element's first text node, so the render markers beside it stay. */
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

/** A delayed call: `run` after `ms`. */
export interface Timer {
  ms: number;
  run: () => void;
}

export interface EditModeOptions {
  /** Sends a save to the dev server; main.ts passes the window's fetch. */
  fetch: typeof fetch;
  /** Schedules a timer; main.ts passes setTimeout. Clears banner messages. */
  later: (timer: Timer) => void;
}

/** Starts listening for Alt+E and marks `<html data-copy-editor>`; the returned function undoes both. */
export function startEditMode(options: EditModeOptions): () => void {
  const listening = new AbortController();
  const { signal } = listening;
  const catalogue: EditCatalogue = structuredClone(en);
  const banner = document.createElement("div");
  banner.id = "copy-edit-banner";
  banner.setAttribute("role", "status");
  const slot = document.createElement("span");
  slot.setAttribute("data-copy-edit-message", "");
  banner.append(BANNER_TEXT, " ", slot);
  let editing: Editing | undefined;
  let saving = false;

  function say(message: Message): void {
    slot.textContent = message.text;
    options.later({
      ms: message.ms,
      run: () => {
        if (slot.textContent === message.text) slot.textContent = "";
      },
    });
  }

  function finish(edit: Editing, done: Message): void {
    edit.element.removeAttribute("contenteditable");
    edit.element.removeAttribute("data-copy-editing");
    edit.element.removeEventListener("keydown", onKey);
    edit.element.removeEventListener("blur", onBlur);
    editing = undefined;
    edit.element.blur();
    say(done);
  }

  function cancel(edit: Editing): void {
    setText({ element: edit.element, text: edit.original });
    finish(edit, { text: MESSAGES.cancelled, ms: MESSAGE_MS });
  }

  interface Post {
    edit: Editing;
    text: string;
  }

  async function post(request: Post): Promise<void> {
    const { edit, text } = request;
    const { element, ids } = edit;
    saving = true;
    element.removeAttribute("contenteditable");
    const response = await options
      .fetch(ENDPOINT, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ ids, text }),
      })
      .catch(() => undefined);
    saving = false;
    const saved = isSaved(response);
    const message = { text: saveMessage({ saved, count: ids.length, text }), ms: MESSAGE_MS };
    if (!saved) {
      element.setAttribute("contenteditable", "true");
      element.focus();
      say(message);
      return;
    }
    setText({ element, text });
    for (const id of ids) catalogue[id] = { text };
    element.setAttribute("data-copy-edited", "");
    finish(edit, message);
  }

  const onCommit = {
    empty: () => say({ text: MESSAGES.empty, ms: MESSAGE_MS }),
    unchanged: (request: Post) =>
      finish(request.edit, { text: MESSAGES.unchanged, ms: MESSAGE_MS }),
    send: (request: Post) => void post(request),
  };

  function commit(edit: Editing): void {
    const typed = edit.element.textContent ?? "";
    onCommit[commitOutcome({ original: edit.original, typed })]({ edit, text: typed.trim() });
  }

  const onKeyAction: Record<KeyAction, (key: KeyInEdit) => void> = {
    type: () => undefined,
    ignore: (key) => key.event.preventDefault(),
    save: (key) => {
      key.event.preventDefault();
      commit(key.edit);
    },
    cancel: (key) => {
      key.event.preventDefault();
      cancel(key.edit);
    },
  };

  function onKey(event: KeyboardEvent): void {
    event.stopPropagation();
    if (editing) onKeyAction[keyAction(event, { saving })]({ event, edit: editing });
  }

  function onBlur(): void {
    if (editing && !saving) cancel(editing);
  }

  function open(edit: Editing): void {
    editing = edit;
    const { element } = edit;
    element.setAttribute("contenteditable", "true");
    element.setAttribute("data-copy-editing", "");
    element.addEventListener("keydown", onKey);
    element.focus();
    element.addEventListener("blur", onBlur);
    // Select only the words: typing over the render markers beside them would delete them.
    const [words = element] = textNodes(element);
    const range = document.createRange();
    range.selectNodeContents(words);
    window.getSelection()?.removeAllRanges();
    window.getSelection()?.addRange(range);
  }

  function start(target: HTMLElement): void {
    const span = target.closest<HTMLElement>("[data-copy-id]");
    const element = span ?? target;
    const original = element.textContent ?? "";
    const ids = editableIds(original, {
      catalogue,
      spanId: span?.getAttribute("data-copy-id") ?? undefined,
    });
    if (chooseIds(ids) === "refuse") say({ text: MESSAGES.refused, ms: REFUSAL_MS });
    else open({ element, ids, original });
  }

  const onPointerAction: Record<PointerAction, (event: Event) => void> = {
    pass: () => undefined,
    caret: (event) => event.stopPropagation(),
    swallow: stop,
    start: (event) => {
      stop(event);
      if (event.target instanceof HTMLElement) start(event.target);
    },
    cancel: (event) => {
      stop(event);
      if (editing) cancel(editing);
    },
  };

  /** Where an event landed: the banner, the open edit (inside it, or an element holding it), or elsewhere. */
  function areaOf(target: Event["target"]): Area {
    if (!(target instanceof Node)) return "elsewhere";
    if (banner.contains(target)) return "banner";
    const element = editing?.element;
    const inEdit = element !== undefined && (element.contains(target) || target.contains(element));
    return inEdit ? "edit" : "elsewhere";
  }

  function onPointer(event: Event): void {
    const state = {
      active: banner.isConnected,
      area: areaOf(event.target),
      click: event.type === "click",
      editing: editing !== undefined,
      saving,
    };
    onPointerAction[pointerAction(state)](event);
  }

  function setEditMode(active: boolean): void {
    if (editing) cancel(editing);
    document.documentElement.toggleAttribute("data-copy-editing", active);
    slot.textContent = "";
    if (active) document.body.append(banner);
    else banner.remove();
  }

  const onToggleAction: Record<ToggleAction, (event: KeyboardEvent) => void> = {
    ignore: () => undefined,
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
  for (const type of POINTER_EVENTS) {
    document.addEventListener(type, onPointer, { capture: true, signal });
  }
  document.documentElement.setAttribute("data-copy-editor", "");
  return () => {
    setEditMode(false);
    listening.abort();
    document.documentElement.removeAttribute("data-copy-editor");
  };
}
