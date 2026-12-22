import { checkFormat, movieFacts, pickTracks } from "./check-format";
import type { PickedTracks, VideoFacts, VideoRejection } from "./check-format";
import type { Movie } from "./mp4/parse-movie";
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

/** A movie with its picked tracks, ready for the delivery rules. */
interface JudgedMovie {
  movie: Movie;
  picked: PickedTracks;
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
  return judgeMovie(result.movie, options);
}

function encode(reason: VideoRejection | "full-range"): RemuxDecision {
  return { action: "encode", reason };
}

function judgeMovie(movie: Movie, options: RemuxOptions): RemuxDecision {
  const picked = pickTracks(movie.tracks);
  if (typeof picked === "string") {
    return encode(picked);
  }
  return judgePicked({ movie, picked, profile: options.profile });
}

function judgePicked(judged: JudgedMovie): RemuxDecision {
  const { movie, picked } = judged;
  const rejection = checkFormat(picked.video, {
    audio: picked.audio,
    bytes: sampleBytes(picked),
    profile: judged.profile,
  });
  if (rejection !== undefined) {
    return encode(rejection);
  }
  const facts = movieFacts(movie, { picked });
  if (facts === undefined) {
    return encode("rotation");
  }
  if (picked.video.sps?.fullRange === true) {
    return encode("full-range");
  }
  if (movie.tiltedMovie) {
    return encode("rotation");
  }
  return { action: "remux", facts };
}

function sampleBytes(picked: PickedTracks): number {
  const audioBytes = picked.audio?.table.bytes ?? 0;
  return picked.video.table.bytes + audioBytes;
}
