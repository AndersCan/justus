import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { tool } from "../video-encoder/clips.ts";

interface ClipOptions {
  folder: string;
  /** Another number gives another file: an album holds each file once. */
  seed: number;
  /** A sound track that says nothing, for a check that must notice it. */
  isSilent?: boolean;
}

/** A moving picture under noise, since a plain one shrinks to a file that a player fetches whole at once. */
function picture(options: { size: string; seconds: number; seed: number }): string[] {
  const { size, seconds, seed } = options;
  const source = `testsrc2=size=${size}:rate=30:duration=${seconds}`;
  return ["-f", "lavfi", "-i", `${source},noise=alls=24:allf=t:all_seed=${seed}`];
}

/** `play-video.js` listens for this tone. */
const TONE = "-f lavfi -i sine=frequency=440:duration=10".split(" ");
const SILENCE = "-f lavfi -i aevalsrc=0:duration=10".split(" ");
const SHARED_FORMAT = [
  ..."-c:v libx264 -preset veryfast -profile:v high -pix_fmt yuv420p -g 60".split(" "),
  ..."-b:v 2300k -maxrate 2300k -bufsize 2300k -c:a aac -b:a 96k -ac 2".split(" "),
];
/** No encoder text in the picture stream (type 6), and the index before the pictures. */
const CLEAN = [
  ..."-c copy -bsf:v filter_units=remove_types=6 -map_metadata -1".split(" "),
  ..."-fflags +bitexact -movflags +faststart".split(" "),
];

/** Four minutes at the default quality, about 70 MB. */
export function writeLongClip(options: ClipOptions): string {
  const { folder, seed, isSilent } = options;
  mkdirSync(folder, { recursive: true });
  const part = path.join(folder, "ten-seconds.mp4");
  const clip = path.join(folder, "long-clip.mp4");
  const seen = picture({ size: "1280x720", seconds: 10, seed });
  runFfmpeg([...seen, ...(isSilent ? SILENCE : TONE), ...SHARED_FORMAT, part]);
  runFfmpeg(["-stream_loop", "23", "-i", part, ...CLEAN, clip]);
  blankTags(clip);
  return clip;
}

/** Three seconds at a larger size than the default quality has, so it must be encoded again. */
export function writeFullHdClip(options: ClipOptions): string {
  const { folder, seed } = options;
  mkdirSync(folder, { recursive: true });
  const clip = path.join(folder, "full-hd.mp4");
  const video = "-c:v libx264 -preset veryfast -pix_fmt yuv420p -g 60 -b:v 12M".split(" ");
  runFfmpeg([...picture({ size: "1920x1080", seconds: 3, seed }), ...video, clip]);
  return clip;
}

/** Forty seconds at a larger size, with sound: once shrunk, still too long to be fetched before a jump. */
export function writeClipToShrink(options: ClipOptions): string {
  const { folder, seed } = options;
  mkdirSync(folder, { recursive: true });
  const part = path.join(folder, "ten-seconds.mp4");
  const clip = path.join(folder, "clip-to-shrink.mp4");
  const video = "-c:v libx264 -preset veryfast -pix_fmt yuv420p -g 60 -b:v 12M".split(" ");
  const sound = "-c:a aac -b:a 128k -ac 2".split(" ");
  const seen = picture({ size: "1920x1080", seconds: 10, seed });
  runFfmpeg([...seen, ...TONE, ...video, ...sound, part]);
  runFfmpeg(["-stream_loop", "3", "-i", part, "-c", "copy", clip]);
  return clip;
}

function runFfmpeg(args: string[]): void {
  execFileSync(tool("ffmpeg"), [..."-v error -y".split(" "), ...args], { stdio: "inherit" });
}

/** ffmpeg always writes a tag box, which the backend refuses. Emptying it in place keeps every offset. */
export function blankTags(clip: string): void {
  const bytes = readFileSync(clip);
  const name = bytes.indexOf("udta");
  const size = bytes.readUInt32BE(name - 4);
  bytes.fill(0, name, name - 4 + size);
  bytes.write("free", name);
  writeFileSync(clip, bytes);
}
