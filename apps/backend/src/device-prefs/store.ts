import { type CoreError, err, ok } from "@ekrooh/bare/core";
import {
  DEVICE_PREF_KEYS,
  DEVICE_PREF_MAX_LENGTH,
  type DevicePrefChange,
  type DevicePrefValues,
} from "@justus/core";
import { createKeptJsonFile } from "../kept-json-file";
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

/** The file's choices, or the version of the newer app that wrote it. */
interface SavedPrefs {
  values: DevicePrefValues;
  newer?: number;
}

/** What the parsed file holds; undefined when it has an unexpected shape. */
function prefsFromJson(parsed: unknown): SavedPrefs | undefined {
  if (typeof parsed !== "object" || parsed === null) return undefined;
  if (!("version" in parsed) || typeof parsed.version !== "number") return undefined;
  if (parsed.version !== FILE_VERSION) return { values: {}, newer: parsed.version };
  return { values: knownValues("values" in parsed ? parsed.values : undefined) };
}

/** This phone's own choices in `dir`. A bad file reads as empty and is kept beside the new one. A
 * file from a newer app is never overwritten. */
export function createDevicePrefsStore(options: DevicePrefsStoreOptions): DevicePrefsStore {
  const { load, save } = createKeptJsonFile<SavedPrefs>({
    ...options,
    name: FILE_NAME,
    empty: { values: {} },
    fromJson: prefsFromJson,
    toJson: ({ values }) => ({ version: FILE_VERSION, values }),
  });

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
      save({ values: { ...loaded.values, [key]: value } });
      return ok({});
    },
  };
}
