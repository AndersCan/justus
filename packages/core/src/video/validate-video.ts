import type { VideoFacts, VideoRejection } from "./check-format";
import { checkFormat, movieFacts, pickTracks } from "./check-format";
import { findHiddenData } from "./find-hidden-data";
import { parseMovie } from "./mp4/parse-movie";
import type { VideoFile } from "./mp4/read-exactly";
import type { VideoProfile } from "./profiles";
import { VIDEO_LIMITS } from "./profiles";

/** A video that passes every rule, or the first rule it breaks. */
export type ValidateResult =
  | { ok: true; facts: VideoFacts }
  | { ok: false; reason: VideoRejection };

/** The output quality the video is checked against. */
export interface ValidateOptions {
  profile: VideoProfile;
}

/** Boxes that carry metadata such as location or copyright text. */
const METADATA_BOXES: readonly string[] = ["udta", "meta", "uuid", "ilst"];

/** Room for encoder priming and a late first picture, which some writers leave out of the header. */
const MAX_LENGTH_DRIFT_MS = 1000;

/** Leading character of iTunes-style metadata boxes. */
const COPYRIGHT_SIGN = "©";

/**
 * Checks a video in the order of the rules: size, then the movie structure, then the tracks, then
 * the encoded format, and last the bytes no track uses. Never throws.
 */
export async function validateVideo(
  file: VideoFile,
  options: ValidateOptions,
): Promise<ValidateResult> {
  const isSizeUsable = Number.isSafeInteger(file.size) && file.size > 0;
  if (!isSizeUsable) {
    return reject("truncated");
  }
  if (file.size > VIDEO_LIMITS.bytes) {
    return reject("too-big");
  }
  const parsed = await parseMovie(file);
  if (!parsed.ok) {
    return reject(parsed.reason);
  }
  const movie = parsed.movie;
  if (movie.brand === "qt  ") {
    return reject("not-mp4");
  }
  const hasOtherTrack = movie.tracks.some((track) => track.kind === "other");
  if (hasOtherTrack) {
    return reject("extra-track");
  }
  const picked = pickTracks(movie.tracks);
  if (typeof picked === "string") {
    return reject(picked);
  }
  if (movie.foreign.some(isMetadataBox)) {
    return reject("metadata");
  }
  if (movie.foreign.length > 0) {
    return reject("unexpected-box");
  }
  if (picked.audio?.quickTimeEntry === true) {
    return reject("audio-codec");
  }
  if (movie.tiltedMovie) {
    return reject("rotation");
  }
  const formatProblem = checkFormat(picked.video, {
    audio: picked.audio,
    bytes: file.size,
    profile: options.profile,
  });
  if (formatProblem !== undefined) {
    return reject(formatProblem);
  }
  const hiddenProblem = await findHiddenData(file, { movie, picked });
  if (hiddenProblem !== undefined) {
    return reject(hiddenProblem);
  }
  const facts = movieFacts(movie, { picked });
  if (facts === undefined) {
    return reject("rotation");
  }
  // Some players show the header's length instead of the one the tracks add up to.
  if (Math.abs(movie.headerDurationMs - facts.durationMs) > MAX_LENGTH_DRIFT_MS) {
    return reject("malformed");
  }
  return { ok: true, facts };
}

/** A failing result for the given rule. */
function reject(reason: VideoRejection): ValidateResult {
  return { ok: false, reason };
}

/** True for a box that carries metadata. */
function isMetadataBox(name: string): boolean {
  const isListed = METADATA_BOXES.includes(name);
  return isListed || name.startsWith(COPYRIGHT_SIGN);
}
