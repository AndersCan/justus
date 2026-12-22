import { checkFormat, movieFacts, pickTracks } from "./check-format";
import type { VideoFacts, VideoRejection } from "./check-format";
import { parseMovie } from "./mp4/parse-movie";
import type { VideoFile } from "./mp4/read-exactly";
import type { VideoProfile } from "./profiles";

/** Remux when the copy can keep its streams; otherwise encode, with the reason. */
export type RemuxDecision =
  | { action: "remux"; facts: VideoFacts }
  | { action: "encode"; reason: VideoRejection | "full-range" };

/** The profile the delivered copy must fit. */
export interface RemuxOptions {
  profile: VideoProfile;
}

/**
 * Decides whether a file can be copied without re-encoding. Other tracks, foreign boxes and
 * spare bytes are fine here: a remux drops them.
 */
export async function checkRemux(file: VideoFile, options: RemuxOptions): Promise<RemuxDecision> {
  const result = await parseMovie(file);
  if (!result.ok) {
    return encode(result.reason);
  }
  const movie = result.movie;
  const picked = pickTracks(movie.tracks);
  if (typeof picked === "string") {
    return encode(picked);
  }
  const audioBytes = picked.audio?.table.bytes ?? 0;
  const rejection = checkFormat(picked.video, {
    audio: picked.audio,
    bytes: picked.video.table.bytes + audioBytes,
    profile: options.profile,
  });
  if (rejection !== undefined) {
    return encode(rejection);
  }
  const facts = movieFacts(movie, { picked });
  if (facts === undefined || movie.tiltedMovie) {
    return encode("rotation");
  }
  if (picked.video.sps?.fullRange === true) {
    return encode("full-range");
  }
  return { action: "remux", facts };
}

function encode(reason: VideoRejection | "full-range"): RemuxDecision {
  return { action: "encode", reason };
}
