/** Shapes of the Alt+E saved-edits file and of the requests that change it. */
export const EDITS_VERSION = 1;

export interface EditsFile {
  version: typeof EDITS_VERSION;
  edits: Record<string, { old: string; new: string }>;
}

export type Catalogue = Record<string, { text: string }>;

export interface EditRequest {
  ids: string[];
  text: string;
}

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isEdit(value: unknown): value is { old: string; new: string } {
  return isRecord(value) && typeof value.old === "string" && typeof value.new === "string";
}

export function isEditsFile(value: unknown): value is EditsFile {
  if (!isRecord(value)) return false;
  const hasVersion = value.version === EDITS_VERSION;
  const edits = value.edits;
  if (!hasVersion || !isRecord(edits)) return false;
  return Object.values(edits).every(isEdit);
}

export function isCatalogue(value: unknown): value is Catalogue {
  if (!isRecord(value)) return false;
  return Object.values(value).every((entry) => isRecord(entry) && typeof entry.text === "string");
}

export function isEditRequest(value: unknown): value is EditRequest {
  if (!isRecord(value)) return false;
  const hasText = typeof value.text === "string";
  const ids = value.ids;
  if (!hasText || !Array.isArray(ids)) return false;
  return ids.every((id) => typeof id === "string");
}
