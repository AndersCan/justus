import { type EditCatalogue, editableIds } from "./edit-lookup";
import { isRecord } from "../../is-copy-edits";
import en from "./en.json";

/**
 * Dev-only copy editor (`pnpm dev:copy`). Alt+E turns it on; a click on a
 * sentence makes it editable in place; Enter saves it through the dev server
 * (`/__copy-edits`), Escape cancels. main.ts loads this module only when
 * VITE_COPY_EDIT=1 in dev, so no build contains it.
 */
const ENDPOINT = "/__copy-edits";
const BANNER_ID = "copy-edit-banner";
const BANNER_TEXT =
  "Editing text: click a sentence, type, Enter saves, Escape cancels. Alt+E leaves edit mode.";

interface Editing {
  element: HTMLElement;
  id: string;
  original: string;
}

interface TextChange {
  element: HTMLElement;
  text: string;
}

/** Replaces the words of `element` in its text node, so the framework's markers around it stay valid. */
function setText(change: TextChange): void {
  const { element, text } = change;
  const nodes = Array.from(element.childNodes).filter((node) => node.nodeType === Node.TEXT_NODE);
  const [first, ...rest] = nodes;
  if (first === undefined) {
    element.append(text);
    return;
  }
  first.textContent = text;
  for (const node of rest) node.remove();
}

/** Why a click cannot start an edit, or undefined when it can. */
export function refusalFor(count: number): string | undefined {
  if (count === 0) {
    return "Not editable here: only plain sentences from the copy catalogue can be edited.";
  }
  if (count > 1) return `This text is shared by ${count} copy ids; edit it in the copy review.`;
  return undefined;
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

/** `openNow` is true when Alt+E was pressed before this module loaded (main.ts counts those presses). */
export function startEditMode(earlyPresses = 0): void {
  const catalogue: EditCatalogue = structuredClone(en);
  let banner: HTMLElement | undefined;
  let editing: Editing | undefined;
  let saving = false;

  function say(message: string): void {
    if (banner !== undefined) banner.textContent = message;
  }

  function finish(): void {
    if (editing === undefined) return;
    const { element } = editing;
    element.removeAttribute("contenteditable");
    element.removeAttribute("data-copy-editing");
    element.removeEventListener("keydown", onKey);
    element.blur();
    editing = undefined;
  }

  function cancel(): void {
    if (editing === undefined || saving) return; // a save in flight owns the edit until it settles
    setText({ element: editing.element, text: editing.original });
    finish();
    say("Edit cancelled: the text is unchanged.");
  }

  async function save(): Promise<void> {
    if (editing === undefined) return;
    const current = editing;
    const { element, id, original } = current;
    const text = (element.textContent ?? "").trim();
    if (text === original.trim()) {
      cancel();
      return;
    }
    saving = true;
    const response = await fetch(ENDPOINT, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ ids: [id], text }),
    }).catch(() => undefined);
    const body: unknown =
      response !== undefined && !response.ok
        ? await response.json().catch(() => undefined)
        : undefined;
    saving = false;
    if (editing !== current) return;
    if (response === undefined) {
      say(saveFailure({ reason: "network error" }));
      return;
    }
    if (!response.ok) {
      say(saveFailure({ reason: response.status, body }));
      return;
    }
    setText({ element, text });
    catalogue[id] = { text };
    element.setAttribute("data-copy-edited", "");
    finish();
    say(`Saved ${id}: "${text}". Reload the page to see it everywhere.`);
  }

  function onKey(event: KeyboardEvent): void {
    event.stopPropagation();
    switch (event.key) {
      case "Enter":
        event.preventDefault();
        void save();
        break;
      case "Escape":
        event.preventDefault();
        cancel();
        break;
      default:
        break;
    }
  }

  function start(target: HTMLElement): void {
    const span = target.closest<HTMLElement>("[data-copy-id]");
    const element = span ?? target;
    const text = element.textContent ?? "";
    const ids = editableIds(text, {
      catalogue,
      spanId: span?.getAttribute("data-copy-id") ?? undefined,
    });
    const refusal = refusalFor(ids.length);
    if (refusal !== undefined) {
      say(refusal);
      return;
    }
    const [id] = ids;
    editing = { element, id, original: text };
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
    const target = event.target;
    if (!(target instanceof HTMLElement)) return;
    if (banner?.contains(target)) return;
    const clickInsideEdit = editing !== undefined && editing.element.contains(target);
    if (clickInsideEdit) return; // the caret moves inside the text
    event.preventDefault();
    event.stopPropagation();
    if (editing !== undefined) {
      cancel();
      return;
    }
    start(target);
  }

  function setEditMode(next: boolean): void {
    if (editing !== undefined) cancel();
    document.documentElement.toggleAttribute("data-copy-editing", next);
    banner?.remove();
    banner = undefined;
    if (!next) return;
    banner = document.createElement("div");
    banner.id = BANNER_ID;
    banner.setAttribute("role", "status");
    banner.textContent = BANNER_TEXT;
    document.body.append(banner);
  }

  window.addEventListener(
    "keydown",
    (event) => {
      const isToggle = event.code === "KeyE" && event.altKey && !event.repeat;
      if (!isToggle) return;
      event.preventDefault();
      event.stopPropagation();
      setEditMode(banner === undefined);
    },
    true,
  );
  document.addEventListener(
    "click",
    (event) => {
      if (banner !== undefined) onClick(event);
    },
    true,
  );
  if (earlyPresses % 2 === 1) setEditMode(true);
}
