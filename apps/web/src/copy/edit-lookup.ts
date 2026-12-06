/** The catalogue shape the edit tools read: only the words matter here. */
export type EditCatalogue = Record<string, { text: string }>;

export interface EditableOptions {
  catalogue: EditCatalogue;
  /** The enclosing `data-copy-id`, when the text is rendered by `t(id)`. */
  spanId?: string;
}

/**
 * The ids a clicked text can be saved under. Texts with a `{` are never
 * editable: their words depend on params.
 */
export function editableIds(text: string, options: EditableOptions): string[] {
  const { catalogue, spanId } = options;
  const trimmed = text.trim();
  if (trimmed === "") return [];
  if (spanId !== undefined) {
    const entry = catalogue[spanId];
    const editable =
      !spanId.startsWith("store.") &&
      entry !== undefined &&
      !entry.text.includes("{") &&
      entry.text === trimmed;
    return editable ? [spanId] : [];
  }
  return Object.keys(catalogue).filter((id) => {
    const entry = catalogue[id];
    return !id.startsWith("store.") && !entry.text.includes("{") && entry.text === trimmed;
  });
}
