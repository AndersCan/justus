import type { FlagReason } from "@justus/core";

const FLAG_REASONS: readonly FlagReason[] = ["sexual", "violence", "harassment", "spam", "other"];

/** A plain JSON object: not null, not an array. */
export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function isFlagReason(value: unknown): value is FlagReason {
  return FLAG_REASONS.some((reason) => reason === value);
}
