import { type CoreError, type Either, ErrorCode } from "@ekrooh/bare/core";
import type { LockConfirmation } from "@justus/core";
import type { PhoneUnlock } from "../machines/kid-mode-machine";

interface AskPhoneOptions {
  isPhoneApp: () => boolean;
  confirm: () => Promise<Either<CoreError, LockConfirmation>>;
}

/**
 * Asks for the phone's own unlock. A phone that cannot show one, and a browser or computer, has none
 * to give, so a parent is never locked out. A prompt left open too long was not answered.
 */
export async function askPhone(options: AskPhoneOptions): Promise<PhoneUnlock> {
  if (!options.isPhoneApp()) return "noScreenLock";
  const [failure, answer] = await options.confirm();
  if (failure) return failure.code === ErrorCode.TIMEOUT ? "notUnlocked" : "noScreenLock";
  if (!answer.available) return "noScreenLock";
  return answer.confirmed ? "unlocked" : "notUnlocked";
}
