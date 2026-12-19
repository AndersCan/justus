/** Pure helpers for `pnpm copy:pr`: turn saved copy edits into an approval change for en.json. */

/** One catalogue entry in en.json. */
export interface CopyEntry {
  text: string;
  status?: string;
}

/** One saved edit: the text before and after the owner's change. */
export interface CopyEdit {
  old: string;
  new: string;
}

/** The saved edits file, as written by the copy-edit mode. */
export interface EditsFile {
  version: number;
  edits: Record<string, CopyEdit>;
}

/** An edit that was applied to the catalogue. */
export interface AppliedEdit {
  id: string;
  old: string;
  new: string;
}

/** An edit that was left out, and why. */
export interface SkippedEdit {
  id: string;
  reason: string;
}

export interface ApplyEditsOptions {
  editsFile: EditsFile;
}

export interface PrBodyOptions {
  /** The edits left out, and why. */
  skipped: SkippedEdit[];
}

/**
 * Applies saved edits to the catalogue from main. Skips ids that are gone or changed on main.
 * Applied entries get the new text and status "approved".
 */
export function applyEdits(
  enJson: Record<string, CopyEntry>,
  options: ApplyEditsOptions,
): { next: Record<string, CopyEntry>; applied: AppliedEdit[]; skipped: SkippedEdit[] } {
  const next = { ...enJson };
  const applied: AppliedEdit[] = [];
  const skipped: SkippedEdit[] = [];
  for (const [id, edit] of Object.entries(options.editsFile.edits)) {
    const entry: CopyEntry | undefined = Object.hasOwn(next, id) ? next[id] : undefined;
    if (entry === undefined) {
      skipped.push({ id, reason: "gone from en.json" });
    } else if (entry.text !== edit.new && entry.text !== edit.old) {
      const reason = `changed on main since you edited it (now: "${entry.text}")`;
      skipped.push({ id, reason });
    } else {
      next[id] = { ...entry, text: edit.new, status: "approved" };
      applied.push({ id, old: edit.old, new: edit.new });
    }
  }
  return { next, applied, skipped };
}

/** Characters that draw nothing or do not break (format characters, non-space blanks, line separators, the no-break hyphen): en.json stores them as \uXXXX escapes. */
const ESCAPED_IN_CATALOGUE =
  /[\p{Cf}\u00A0\u1680\u2000-\u200A\u202F\u205F\u3000\u2011\u2028\u2029]/gu;

/** The en.json text for `next`: 2-space JSON with a trailing newline. */
export function catalogueText(next: Record<string, CopyEntry>): string {
  const json = JSON.stringify(next, undefined, 2);
  const escaped = json.replace(ESCAPED_IN_CATALOGUE, (char) => {
    // One \uXXXX per UTF-16 code unit: astral characters (e.g. tag characters) are surrogate pairs.
    return Array.from(
      { length: char.length },
      (_, i) => `\\u${char.charCodeAt(i).toString(16).padStart(4, "0")}`,
    ).join("");
  });
  return `${escaped}\n`;
}

/** A table cell: one line, with pipes escaped. */
function cell(text: string): string {
  return text.replace(/\r?\n/g, " ").replace(/\|/g, "\\|");
}

/**
 * The PR body: a table of id, old and new text, then the edits left out and why.
 */
export function prBody(applied: AppliedEdit[], options: PrBodyOptions): string {
  const lines = ["| id | old | new |", "| --- | --- | --- |"];
  for (const row of applied) {
    const id = cell(row.id);
    const old = cell(row.old);
    const replacement = cell(row.new);
    lines.push(`| ${id} | ${old} | ${replacement} |`);
  }
  if (options.skipped.length > 0) {
    lines.push("", "Not included:", "");
    for (const row of options.skipped) {
      const id = cell(row.id);
      const reason = cell(row.reason);
      lines.push(`- ${id}: ${reason}`);
    }
  }
  const text = lines.join("\n");
  return `${text}\n`;
}

/** The PR title for `count` approved strings. */
export function prTitle(count: number): string {
  const noun = count === 1 ? "string" : "strings";
  return `Approve reviewed copy (${count} ${noun})`;
}
