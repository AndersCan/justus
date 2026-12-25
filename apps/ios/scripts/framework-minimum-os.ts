import { compareVersions } from "../../../scripts/release-preflight.ts";

export interface SetMinimumOSVersionOptions {
  version: string;
}

export type PlistUpdate = { ok: true; text: string } | { ok: false; error: string };

/**
 * Raise the `MinimumOSVersion` string in a framework's Info.plist text to the app's.
 * Fails when the framework needs a newer iOS than the app: a lower value would only hide that.
 */
export function setMinimumOSVersion(
  plistText: string,
  options: SetMinimumOSVersionOptions,
): PlistUpdate {
  const pattern = /(<key>MinimumOSVersion<\/key>\s*<string>)([^<]*)(<\/string>)/;
  const current = pattern.exec(plistText)?.[2];
  if (current === undefined) {
    return { ok: false, error: "Info.plist has no MinimumOSVersion key" };
  }
  const needed = current.split(".").map(Number);
  const target = options.version.split(".").map(Number);
  if (compareVersions(needed, target) > 0) {
    return {
      ok: false,
      error: `MinimumOSVersion is ${current}, higher than the app's ${options.version}`,
    };
  }
  const text = plistText.replace(
    pattern,
    (_match, open: string, _current: string, close: string) => open + options.version + close,
  );
  return { ok: true, text };
}
