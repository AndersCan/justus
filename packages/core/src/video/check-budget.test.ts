import { expect, it } from "vite-plus/test";
import { checkFormat, pickTracks } from "./check-format";
import { maxOutputBytes } from "./encode-target";
import { maxCopyBytes } from "./judge-encode";
import { parseMovie } from "./mp4/parse-movie";
import { VIDEO_PROFILES } from "./profiles";
import { fileOf, fixture } from "./testing-mp4";

const profile = VIDEO_PROFILES.default;

it("a video whose sound goes on after the picture is allowed the bytes of its whole length", async () => {
  const movie = await parseMovie(fileOf(fixture("chrome.mp4")));
  const picked = movie.ok ? pickTracks(movie.movie.tracks) : "no-video-track";
  if (typeof picked === "string" || !picked.audio) {
    throw new Error("the fixture has a picture and sound");
  }
  const durationMs = 60_000;
  const audio = { ...picked.audio, durationMs, edit: { emptyMs: 0, startMs: 0, endMs: 0 } };
  const bytes = maxOutputBytes({ durationMs, profile });
  expect(checkFormat(picked.video, { audio, bytes, profile })).toBeUndefined();
  // The app judges its copy by the length of the whole picked file, sound included.
  const largestKept = maxCopyBytes({ sourceBytes: Infinity, durationMs }, { profile });
  expect(checkFormat(picked.video, { audio, bytes: largestKept, profile })).toBeUndefined();
  expect(checkFormat(picked.video, { audio: undefined, bytes: largestKept, profile })).toBe(
    "bitrate",
  );
  expect(checkFormat(picked.video, { audio, bytes: bytes + 1, profile })).toBe("bitrate");
});
