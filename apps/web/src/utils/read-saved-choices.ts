import type { CoreError, Either } from "@ekrooh/bare/core";
import type { DevicePrefValues } from "@justus/core";
import { isAnswer } from "./is-answer";

interface ReadSavedChoicesOptions {
  read: () => Promise<Either<CoreError, { values: DevicePrefValues }>>;
  wait: (ms: number) => Promise<void>;
}

/** A lost connection fails at once, so the next try waits a little. */
const PAUSE_MS = 500;

/** Asks for this phone's choices until the backend answers, so Kid mode never ends by a bad start. */
export async function readSavedChoices(
  options: ReadSavedChoicesOptions,
): Promise<DevicePrefValues | undefined> {
  const [failure, saved] = await options.read();
  if (saved) return saved.values;
  if (isAnswer(failure)) return undefined;
  await options.wait(PAUSE_MS);
  return readSavedChoices(options);
}
