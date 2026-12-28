import type { Photo } from "@justus/core";

import { copy } from "../copy/copy";

const BYTES_PER_MEGABYTE = 1_000_000;
const BYTES_PER_GIGABYTE = 1_000_000_000;
const MEGABYTES_PER_GIGABYTE = 1000;

/** Under this many megabytes the size keeps one decimal; from here up it rounds to whole megabytes. */
const DECIMAL_LIMIT_MB = 9.95;

const SECONDS_PER_HOUR = 3600;
const SECONDS_PER_MINUTE = 60;

/** The length as "0:42", or "1:02:03" from an hour on. Whole seconds, at least 0:01. */
export function videoLength(durationMs: number): string {
  const seconds = Math.max(1, Math.round(durationMs / 1000));
  const hours = Math.floor(seconds / SECONDS_PER_HOUR);
  const minutes = Math.floor((seconds % SECONDS_PER_HOUR) / SECONDS_PER_MINUTE);
  const secondsPart = String(seconds % SECONDS_PER_MINUTE).padStart(2, "0");
  if (hours === 0) {
    return `${minutes}:${secondsPart}`;
  }
  const minutesPart = String(minutes).padStart(2, "0");
  return `${hours}:${minutesPart}:${secondsPart}`;
}

/**
 * The file size as "12 MB" (a megabyte is 1,000,000 bytes), or "1.2 GB" from 1000 MB on.
 * One decimal under 10 MB, at least 0.1 MB; whole megabytes up to 999 MB, one decimal in GB.
 */
export function videoSize(bytes: number): string {
  const megabytes = bytes / BYTES_PER_MEGABYTE;
  if (megabytes < DECIMAL_LIMIT_MB) {
    const tenths = Math.max(1, Math.round(megabytes * 10));
    const whole = Math.floor(tenths / 10);
    const decimal = tenths % 10;
    return copy("lightbox.video_size", { megabytes: `${whole}.${decimal}` });
  }
  const rounded = Math.round(megabytes);
  if (rounded < MEGABYTES_PER_GIGABYTE) {
    return copy("lightbox.video_size", { megabytes: rounded });
  }
  const gigabytes = (bytes / BYTES_PER_GIGABYTE).toFixed(1);
  return copy("lightbox.video_size_gb", { gigabytes });
}

/** True when a phone that has the full video is connected now, or when the list of holders is not known yet (the playing attempt tells). */
export function isHolderConnected(photo: Pick<Photo, "holders">): boolean {
  const { holders } = photo;
  if (holders === undefined) {
    return true;
  }
  if (holders.kind === "removed") {
    return false;
  }
  return holders.others.some((member) => member.connected);
}

/** True when this phone has the full copy: it added the photo, or the copy arrived. An original it added may have been cleared. */
export function isHeldHere(photo: Pick<Photo, "holders" | "mine" | "original">): boolean {
  return photo.holders?.here === true || (photo.mine === true && photo.original === undefined);
}
