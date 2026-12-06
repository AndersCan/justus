/** Params for `{name}` and `{n?one:other}` placeholders in a catalogue text. */
export type CopyParams = Record<string, string | number>;

const PLACEHOLDER = /\{(\w+)(?:\?([^:}]*):([^}]*))?\}/g;

/** Text with its placeholders filled; a missing param leaves the placeholder as written. */
export function fill(text: string, params: CopyParams = {}): string {
  return text.replace(PLACEHOLDER, (whole, name: string, one?: string, other?: string) => {
    const paramValue = params[name];
    if (paramValue === undefined) return whole;
    if (one === undefined) return String(paramValue);
    return Number(paramValue) === 1 ? one : (other ?? "");
  });
}
