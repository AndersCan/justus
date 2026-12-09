/** Alt+E, once per press: a held key does not count, nor does Alt+E without the E key. */
export interface KeyPress {
  code: string;
  altKey: boolean;
  repeat: boolean;
}

export function isToggleKey(press: KeyPress): boolean {
  return press.code === "KeyE" && press.altKey && !press.repeat;
}

/** Clicked text with one or more owning ids opens an edit; none refuses it. */
export type Choice = "open" | "refuse";

export function chooseIds(ids: string[]): Choice {
  return ids.length === 0 ? "refuse" : "open";
}

export interface Commit {
  original: string;
  typed: string;
}

export type CommitOutcome = "empty" | "unchanged" | "send";

/** Trimmed text decides a commit: nothing typed keeps the edit open, the same words close it, others save. */
export function commitOutcome(options: Commit): CommitOutcome {
  const text = options.typed.trim();
  if (text === "") return "empty";
  return text === options.original.trim() ? "unchanged" : "send";
}

export interface Answer {
  ok: boolean;
}

/** A save counts only when the server answered ok; the body is not read. No answer is a network error. */
export function isSaved(answer: Answer | undefined): boolean {
  return answer?.ok === true;
}

export interface SaveMessage {
  saved: boolean;
  count: number;
  text: string;
}

/** The banner line for a finished save; the text stays in edit when it failed. */
export function saveMessage(options: SaveMessage): string {
  const { saved, count, text } = options;
  if (!saved) return "Couldn't save this edit. Your text is still here. Press Enter to try again.";
  return count === 1 ? `Saved: "${text}"` : `Saved in ${count} places: "${text}"`;
}

export interface KeyPressed {
  key: string;
  shiftKey: boolean;
}

export interface SaveState {
  saving: boolean;
}

export type KeyAction = "type" | "ignore" | "save" | "cancel";

/** A key inside an open edit: every key is ignored while a save is in flight; Shift+Enter is not a newline. */
export function keyAction(press: KeyPressed, state: SaveState): KeyAction {
  if (state.saving) return "ignore";
  if (press.key === "Enter") return press.shiftKey ? "ignore" : "save";
  if (press.key === "Escape") return "cancel";
  return "type";
}

export type Area = "banner" | "edit" | "holder" | "elsewhere";

/** A page node, as far as `areaOf` needs one. */
export interface Contains<T> {
  contains(other: T): boolean;
}

export interface Landing<T extends Contains<T>> {
  /** The event's target, when it is a page node. */
  target: T | undefined;
  banner: T;
  /** The open edit, if any. */
  edit: T | undefined;
  /** The button or link holding the open edit, if any. */
  holder: T | undefined;
}

/** Where an event landed: the banner, inside the open edit, on the button or link holding it, or elsewhere. */
export function areaOf<T extends Contains<T>>(options: Landing<T>): Area {
  const { target, banner, edit, holder } = options;
  if (target === undefined) return "elsewhere";
  if (banner.contains(target)) return "banner";
  if (edit === undefined) return "elsewhere";
  if (edit.contains(target)) return "edit";
  if (holder === undefined) return "elsewhere";
  return holder.contains(target) ? "holder" : "elsewhere";
}

export interface PointerState {
  active: boolean;
  area: Area;
  click: boolean;
  editing: boolean;
  saving: boolean;
}

export type PointerAction = "pass" | "caret" | "swallow" | "start" | "cancel";

/**
 * What a pointer or submit event does in edit mode. The banner passes; the open text only
 * keeps the caret (stopPropagation); anything else is swallowed. A click elsewhere also starts
 * or cancels an edit, unless a save is in flight; a press on an element holding the open edit
 * (its button) changes nothing, so focus stays in the text.
 */
export function pointerAction(state: PointerState): PointerAction {
  if (!state.active || state.area === "banner") return "pass";
  if (state.area === "edit") return "caret";
  const startsOrCancels = state.click && !state.saving && state.area !== "holder";
  if (!startsOrCancels) return "swallow";
  return state.editing ? "cancel" : "start";
}

export type ToggleAction = "ignore" | "show" | "hide";

export interface ToggleState {
  active: boolean;
  saving: boolean;
}

/** Alt+E turns edit mode on or off. While a save is in flight it is ignored, so the key falls to the open edit. */
export function toggleAction(press: KeyPress, state: ToggleState): ToggleAction {
  if (!isToggleKey(press) || state.saving) return "ignore";
  return state.active ? "hide" : "show";
}

/** The banner's fixed line while edit mode is on. */
export const BANNER_TEXT = "Editing text. Click any text to change it. Alt+E to stop.";

/** The banner's messages, and how long each stays. */
export const MESSAGES = {
  refused:
    "This text has a blank in it or isn't in the catalogue. Edit it in the copy-review session.",
  empty: "Text can't be empty. Type something, or press Escape to keep the old text.",
  unchanged: "No change.",
  cancelled: "Cancelled. Nothing changed.",
} as const;
export const MESSAGE_MS = 2000;
export const REFUSAL_MS = 3000;

export interface EditedState {
  /** Ids the edits file already holds. */
  edited: ReadonlySet<string>;
}

/** Whether text owned by `ids` was saved before, so edit mode marks it. */
export function isEdited(ids: readonly string[], state: EditedState): boolean {
  return ids.some((id) => state.edited.has(id));
}
