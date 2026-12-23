import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { tool } from "../video-encoder/clips.ts";

const TEN_SECONDS = [
  "-f",
  "lavfi",
  "-i",
  // Noise, because a plain test picture shrinks to a file that a player fetches whole at once.
  "testsrc2=size=1280x720:rate=30:duration=10,noise=alls=24:allf=t",
  "-f",
  "lavfi",
  "-i",
  "sine=frequency=440:duration=10",
];
const SHARED_FORMAT = [
  ..."-c:v libx264 -preset veryfast -profile:v high -pix_fmt yuv420p -g 60".split(" "),
  ..."-b:v 2300k -maxrate 2300k -bufsize 2300k -c:a aac -b:a 96k -ac 2".split(" "),
];
/** No encoder text in the picture stream (type 6), and the index before the pictures. */
const CLEAN = [
  ..."-c copy -bsf:v filter_units=remove_types=6 -map_metadata -1".split(" "),
  ..."-fflags +bitexact -movflags +faststart".split(" "),
];

/** Four minutes at the default quality, about 70 MB: too much for a player to fetch before a jump. */
export function writeLongClip(folder: string): string {
  mkdirSync(folder, { recursive: true });
  const part = path.join(folder, "ten-seconds.mp4");
  const clip = path.join(folder, "long-clip.mp4");
  runFfmpeg([...TEN_SECONDS, ...SHARED_FORMAT, part]);
  runFfmpeg(["-stream_loop", "23", "-i", part, ...CLEAN, clip]);
  blankTags(clip);
  return clip;
}

/** A clip of three seconds that is larger than the default quality allows, so it must be encoded again. */
export function writeFullHdClip(folder: string): string {
  mkdirSync(folder, { recursive: true });
  const clip = path.join(folder, "full-hd.mp4");
  const picture = "testsrc2=size=1920x1080:rate=30:duration=3,noise=alls=40:allf=t";
  const video = "-c:v libx264 -preset veryfast -pix_fmt yuv420p -g 60 -b:v 12M".split(" ");
  runFfmpeg(["-f", "lavfi", "-i", picture, ...video, clip]);
  return clip;
}

function runFfmpeg(args: string[]): void {
  execFileSync(tool("ffmpeg"), [..."-v error -y".split(" "), ...args], { stdio: "inherit" });
}

/** ffmpeg always writes a tag box, which the backend refuses. Emptying it in place keeps every offset. */
function blankTags(clip: string): void {
  const bytes = readFileSync(clip);
  const name = bytes.indexOf("udta");
  const size = bytes.readUInt32BE(name - 4);
  bytes.fill(0, name, name - 4 + size);
  bytes.write("free", name);
  writeFileSync(clip, bytes);
}
