/** Pure helpers for `pnpm copy:pr`: turn saved copy edits into an approval change for en.json. */

/**
 * @typedef {object} ApplyEditsOptions
 * @property {{ version: number, edits: Record<string, {old: string, new: string}> }} editsFile
 */

/**
 * Applies saved edits to the catalogue from main. Skips ids that are gone or changed on main.
 * Applied entries get the new text and status "approved".
 *
 * @param {Record<string, {text: string, status?: string}>} enJson
 * @param {ApplyEditsOptions} options
 * @returns {{ next: object, applied: object[], skipped: object[] }}
 */
export function applyEdits(enJson, options) {
  const next = { ...enJson };
  const applied = [];
  const skipped = [];
  for (const [id, edit] of Object.entries(options.editsFile.edits)) {
    const entry = Object.hasOwn(next, id) ? next[id] : undefined;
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

/** The en.json text for `next`: 2-space JSON with a trailing newline. */
export function catalogueText(next) {
  const json = JSON.stringify(next, undefined, 2);
  return `${json}\n`;
}

/** A table cell: one line, with pipes escaped. */
function cell(text) {
  return text.replace(/\r?\n/g, " ").replace(/\|/g, "\\|");
}

/**
 * @typedef {object} PrBodyOptions
 * @property {{id: string, reason: string}[]} skipped the edits left out, and why
 */

/**
 * The PR body: a table of id, old and new text, then the edits left out and why.
 *
 * @param {{id: string, old: string, new: string}[]} applied
 * @param {PrBodyOptions} options
 */
export function prBody(applied, options) {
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
export function prTitle(count) {
  const noun = count === 1 ? "string" : "strings";
  return `Approve reviewed copy (${count} ${noun})`;
}
