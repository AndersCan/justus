import { type CoreError, err, ok } from "@ekrooh/bare/core";
import {
  DEVICE_PREF_KEYS,
  DEVICE_PREF_MAX_LENGTH,
  type DevicePrefChange,
  type DevicePrefValues,
} from "@justus/core";
import { readJsonFile, writeJsonFile } from "../json-file";
import type { Files, Paths } from "../ports/files";

type DevicePrefsStoreOptions = { dir: string; files: Files; paths: Paths };

const FILE_NAME = "device-prefs.json";
const FILE_VERSION = 1;

export const PREFS_NEWER_VERSION = "justus.prefs/unsupported-version";
export const PREFS_BAD_VALUE = "justus.prefs/bad-value";

export type DevicePrefsStore = {
  read(): [null, DevicePrefValues] | [CoreError, null];
  write(change: DevicePrefChange): [null, Record<string, never>] | [CoreError, null];
};

/** Text short enough to send back to the page. */
function isKeepable(choice: unknown): choice is string {
  return typeof choice === "string" && choice.length <= DEVICE_PREF_MAX_LENGTH;
}

/** The known keys of `saved` that hold a keepable choice. */
function knownValues(saved: unknown): DevicePrefValues {
  const values: DevicePrefValues = {};
  if (typeof saved !== "object" || saved === null) return values;
  const entries = new Map<string, unknown>(Object.entries(saved));
  for (const key of DEVICE_PREF_KEYS) {
    const choice = entries.get(key);
    if (isKeepable(choice)) values[key] = choice;
  }
  return values;
}

/** This phone's own choices in `dir`. Read once on first use, then served from memory; a bad file
 * reads as empty. A file from a newer app is never overwritten. */
export function createDevicePrefsStore(options: DevicePrefsStoreOptions): DevicePrefsStore {
  const { files, paths } = options;
  const file = paths.join(options.dir, FILE_NAME);
  let cache: { values: DevicePrefValues; newer?: number } | undefined;

  function load() {
    if (cache) return cache;
    cache = { values: {} };
    const parsed = readJsonFile(files, file, FILE_NAME);
    if (typeof parsed !== "object" || parsed === null || !("version" in parsed)) return cache;
    if (parsed.version === FILE_VERSION) {
      cache.values = knownValues("values" in parsed ? parsed.values : undefined);
    } else if (typeof parsed.version === "number") {
      cache.newer = parsed.version;
    }
    return cache;
  }

  function newerError(version: number) {
    return err(
      PREFS_NEWER_VERSION,
      `${FILE_NAME} version ${version} is newer than this app: update Justus`,
    );
  }

  return {
    read() {
      const loaded = load();
      if (loaded.newer !== undefined) return newerError(loaded.newer);
      return ok(loaded.values);
    },
    write(change) {
      const { key, value } = change;
      const loaded = load();
      if (loaded.newer !== undefined) return newerError(loaded.newer);
      if (!DEVICE_PREF_KEYS.includes(key)) {
        return err(PREFS_BAD_VALUE, `unknown choice: ${String(key)}`);
      }
      if (!isKeepable(value)) {
        return err(PREFS_BAD_VALUE, `${key} is not text of ${DEVICE_PREF_MAX_LENGTH} or less`);
      }
      const values = { ...loaded.values, [key]: value };
      writeJsonFile(files, options.dir, file, { version: FILE_VERSION, values });
      cache = { values };
      return ok({});
    },
  };
}
