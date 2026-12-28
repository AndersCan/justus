/**
 * Whether the Admin still has to hear that no computer takes requests while their phone is off: the phone of
 * their helper was replaced, or they are on a new phone themselves. It ends when they pick one, or want none.
 */
import { isTextJSON } from "./records";

export type NoHelperNotice = { isDue: boolean };

export const NO_NOTICE: NoHelperNotice = { isDue: false };

export function noticeToJson(notice: NoHelperNotice): unknown {
  return { version: 1, ...notice };
}

/** The notice in the parsed file, or undefined when it is not one this version wrote. */
export function noticeFromJson(parsed: unknown): NoHelperNotice | undefined {
  if (!isTextJSON(parsed) || parsed.version !== 1) return undefined;
  const { isDue } = parsed;
  return typeof isDue === "boolean" ? { isDue } : undefined;
}
