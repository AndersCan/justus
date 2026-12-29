import type { KeptJsonFile } from "./kept-json-file";
import { errText } from "./p2p-log";

interface KeepWhenFullOptions {
  onRefused: (error: Error) => void;
}

export interface KeepOptions {
  /** With it, what a full disk did not take does not count. */
  mustSave?: boolean;
}

export interface KeptWhenFull<Value> {
  load: () => Value;
  /**
   * The error when the disk refused the value. It counts all the same until the app ends, and is saved with
   * the next change; with `mustSave` the value before stands.
   */
  keep: (value: Value, options?: KeepOptions) => Error | undefined;
  /** Whether what counts is on the disk. */
  isSaved: () => boolean;
}

/** A saved file whose newest value counts also while the disk is full. */
export function keepWhenFull<Value>(
  file: KeptJsonFile<Value>,
  options: KeepWhenFullOptions,
): KeptWhenFull<Value> {
  let unsaved: { value: Value } | undefined;

  return {
    load: () => (unsaved ? unsaved.value : file.load()),
    keep(value, keepOptions = {}) {
      try {
        if (value !== file.load()) file.save(value);
        unsaved = undefined;
        return undefined;
      } catch (thrown: unknown) {
        const error = thrown instanceof Error ? thrown : new Error(errText(thrown));
        if (!keepOptions.mustSave) unsaved = { value };
        options.onRefused(error);
        return error;
      }
    },
    isSaved: () => unsaved === undefined,
  };
}
