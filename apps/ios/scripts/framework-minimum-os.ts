export interface SetMinimumOSVersionOptions {
  version: string;
}

export type PlistUpdate = { ok: true; text: string } | { ok: false; error: string };

/** Set the `MinimumOSVersion` string in a framework's Info.plist text. */
export function setMinimumOSVersion(
  plistText: string,
  options: SetMinimumOSVersionOptions,
): PlistUpdate {
  const pattern = /(<key>MinimumOSVersion<\/key>\s*<string>)[^<]*(<\/string>)/;
  if (!pattern.test(plistText)) {
    return { ok: false, error: "Info.plist has no MinimumOSVersion key" };
  }
  const text = plistText.replace(
    pattern,
    (_match, open: string, close: string) => open + options.version + close,
  );
  return { ok: true, text };
}
