import type { FullPhotoState } from "../../views/viewer-slides";

const names: readonly string[] = ["nothingOpen", "full", "gettingFull", "showingSmallCopy", "requestFailed"];

/** Whether a state name read from the full-copy machine is one of its states. */
export function isFullPhotoState(value: unknown): value is FullPhotoState {
  return typeof value === "string" && names.includes(value);
}
