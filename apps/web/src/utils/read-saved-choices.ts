import { type CoreError, type Either, ErrorCode } from "@ekrooh/bare/core";
import type { DevicePrefValues } from "@justus/core";

interface ReadSavedChoicesOptions {
  read: () => Promise<Either<CoreError, { values: DevicePrefValues }>>;
  wait: (ms: number) => Promise<void>;
}

/** A lost connection fails at once, so the next try waits a little. */
const PAUSE_MS = 500;

/** The backend is late or the connection is lost: neither says anything about the choices. */
const NOT_ANSWERED: readonly string[] = [ErrorCode.TIMEOUT, ErrorCode.TRANSPORT_ERROR];

/** Asks for this phone's choices until the backend answers, so Kid mode never ends by a bad start. */
export async function readSavedChoices(
  options: ReadSavedChoicesOptions,
): Promise<DevicePrefValues | undefined> {
  const [failure, saved] = await options.read();
  if (saved) return saved.values;
  if (!NOT_ANSWERED.includes(failure.code)) return undefined;
  await options.wait(PAUSE_MS);
  return readSavedChoices(options);
}
