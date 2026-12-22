import type { MetadataTags } from "mediabunny";

const LOCAL_TIME = /^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2})(?:\.\d+)?([+-]\d{2}):?(\d{2})$/;
/** Phones and cameras with no clock write 1904 or 1970. */
const FIRST_PLAUSIBLE_YEAR = 1990;

/** When the video was filmed, as photos write it. Local time with its zone wins over UTC. */
export function filmedAt(tags: MetadataTags): string | undefined {
  const local = LOCAL_TIME.exec(String(tags.raw?.["com.apple.quicktime.creationdate"] ?? ""));
  if (local) {
    return `${local[1]}${local[2]}:${local[3]}`;
  }
  const created = tags.creationTime;
  if (!created || created.getUTCFullYear() < FIRST_PLAUSIBLE_YEAR) {
    return undefined;
  }
  return `${created.toISOString().slice(0, "2026-01-01T00:00:00".length)}+00:00`;
}
