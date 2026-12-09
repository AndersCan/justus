import { isToggleKey, type KeyPress } from "./toggle-key";
import { isRecord } from "../../is-copy-edits";

/** What the dev copy editor (edit-mode.ts) does with each click, key and save answer. */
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

export interface SaveState {
  saving: boolean;
}

/** A key inside an open edit: Enter saves, Escape cancels, neither acts while a save is in flight. */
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

export interface ToggleState {
  active: boolean;
  saving: boolean;
}

/** Alt+E turns edit mode on or off; while a save is in flight it is held. */
export function toggleAction(press: KeyPress, state: ToggleState): ToggleAction {
  if (!isToggleKey(press)) return "ignore";
  if (state.saving) return "hold";
  return state.active ? "hide" : "show";
}

/** Alt+E presses made before this module loaded (main.ts counts them): an odd count starts it on. */
export function startsOn(earlyPresses: number): boolean {
  return earlyPresses % 2 === 1;
}
