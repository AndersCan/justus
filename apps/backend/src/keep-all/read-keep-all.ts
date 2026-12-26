import type { KeepAllSetting } from "@justus/core";

/** The saved setting of one album, or undefined when it is missing or damaged. */
export function readKeepAll(value: unknown): KeepAllSetting | undefined {
  if (typeof value !== "object" || value === null || !("mobileData" in value)) {
    return undefined;
  }
  const { mobileData } = value;
  if (typeof mobileData !== "boolean") {
    return undefined;
  }
  return "skipsBigVideos" in value && value.skipsBigVideos === true
    ? { mobileData, skipsBigVideos: true }
    : { mobileData };
}
