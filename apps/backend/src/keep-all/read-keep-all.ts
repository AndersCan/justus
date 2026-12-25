import type { KeepAll } from "@justus/core";

/** The saved setting of one album, or undefined when it is missing or damaged. */
export function readKeepAll(value: unknown): Pick<KeepAll, "mobileData"> | undefined {
  if (typeof value !== "object" || value === null || !("mobileData" in value)) {
    return undefined;
  }
  const { mobileData } = value;
  return typeof mobileData === "boolean" ? { mobileData } : undefined;
}
