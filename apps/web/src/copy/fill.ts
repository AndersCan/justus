/** Params for `{name}` and `{n?one:other}` placeholders in a catalogue text. */
export type CopyParams = Record<string, string | number>;

const PLACEHOLDER = /\{(\w+)(?:\?([^:}]*):([^}]*))?\}/g;

/** Text with its placeholders filled; a missing param leaves the placeholder as written. */
export function fill(text: string, params: CopyParams = {}): string {
  return text.replace(PLACEHOLDER, (whole, name: string, one?: string, other?: string) => {
    const v = params[name];
    if (v === undefined) return whole;
    if (one === undefined) return String(v);
    return Number(v) === 1 ? one : (other ?? "");
  });
}
