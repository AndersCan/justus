import { type CoreError, type Either, ErrorCode } from "@ekrooh/bare/core";
import type { LockConfirmation } from "@justus/core";
import type { PhoneUnlock } from "../machines/kid-mode-machine";

interface AskPhoneOptions {
  isPhoneApp: () => boolean;
  confirm: () => Promise<Either<CoreError, LockConfirmation>>;
}

/** What an app without the unlock answers. Any other failure says nothing about the phone. */
const CANNOT_ASK: readonly string[] = [
  ErrorCode.UNSUPPORTED_EVENT,
  ErrorCode.UNSUPPORTED_CAPABILITY,
];

/**
 * Asks for the phone's own unlock. An app that cannot show one, and a browser or computer, has none
 * to give, so a parent is never locked out. A lost connection or a prompt left open too long is no
 * unlock, and the phone is asked again next time.
 */
export async function askPhone(options: AskPhoneOptions): Promise<PhoneUnlock> {
  if (!options.isPhoneApp()) return "noScreenLock";
  const [failure, answer] = await options.confirm();
  if (failure) return CANNOT_ASK.includes(failure.code) ? "noScreenLock" : "notUnlocked";
  if (!answer.available) return "noScreenLock";
  return answer.confirmed ? "unlocked" : "notUnlocked";
}
