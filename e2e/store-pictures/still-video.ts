import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { tool } from "../video-encoder/clips.ts";
import { blankTags } from "../video-in-app/long-clip.ts";

interface StillVideo {
  video: Buffer;
  poster: Buffer;
}

const SIZE =
  "scale=1280:720:force_original_aspect_ratio=increase,crop=1280:720,setsar=1,sidedata=delete:type=ICC_PROFILE";
/** As small as the apps make a poster: another phone refuses one with a side above 1024 px. */
const POSTER_SIZE = `${SIZE},scale=640:360`;
const ENCODE = "-c:v libx264 -preset veryfast -profile:v high -pix_fmt yuv420p -r 30 -g 60";
const CLEAN =
  "-c copy -bsf:v filter_units=remove_types=6 -map_metadata -1 -fflags +bitexact -movflags +faststart";

/** A video of 20 seconds that shows one photo, and its poster, as the phone app hands them to the album. */
export function stillVideo(photo: string): StillVideo {
  const folder = mkdtempSync(path.join(tmpdir(), "store-video-"));
  const [raw, clip, poster] = ["raw.mp4", "clip.mp4", "poster.jpg"].map((name) =>
    path.join(folder, name),
  );
  try {
    ffmpeg(["-loop", "1", "-i", photo, "-t", "20", "-vf", SIZE, ...ENCODE.split(" "), raw]);
    ffmpeg(["-i", raw, ...CLEAN.split(" "), clip]);
    blankTags(clip);
    ffmpeg([
      "-i",
      photo,
      "-vf",
      POSTER_SIZE,
      "-map_metadata",
      "-1",
      "-q:v",
      "2",
      "-flags:v",
      "+bitexact",
      poster,
    ]);
    return { video: readFileSync(clip), poster: readFileSync(poster) };
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
}

function ffmpeg(args: string[]): void {
  execFileSync(tool("ffmpeg"), ["-v", "error", "-y", ...args], { stdio: "inherit" });
}
