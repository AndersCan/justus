/** Prints what the video profiles save and cost per clip; how to run it is in docs/adr/0005-video-format-and-playback.md. */
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, extname, join } from "node:path";
import { VIDEO_KEYFRAME_SECONDS, VIDEO_PROFILES } from "../../packages/core/src/video/profiles.ts";

const SECONDS = 20;
const FULL_SIZE = "1920:1080";
const BYTES_PER_MB = 1_000_000;

interface EncodeRequest {
  from: string;
  to: string;
}

interface ShrinkRequest extends EncodeRequest {
  profile: keyof typeof VIDEO_PROFILES;
}

interface MeasureOptions {
  /** Where the encodes go. */
  folder: string;
}

function ffmpeg(args: readonly string[]): void {
  const quiet = ["-hide_banner", "-loglevel", "error", "-y"];
  execFileSync("ffmpeg", [...quiet, ...args], { stdio: "inherit" });
}

/** The clip as a phone would film it: 1080p at 30 frames a second, HEVC at 8 Mbit/s, no sound. */
function filmAsPhone(request: EncodeRequest): void {
  const fill = `scale=${FULL_SIZE}:force_original_aspect_ratio=increase:flags=bicubic`;
  const filter = `fps=30,${fill},crop=${FULL_SIZE},format=yuv420p`;
  const rate = ["-b:v", "8M", "-maxrate", "12M", "-bufsize", "16M"];
  const video = ["-vf", filter, "-c:v", "libx265", "-preset", "medium", ...rate];
  const quiet = ["-x265-params", "log-level=error"];
  ffmpeg(["-i", request.from, "-t", String(SECONDS), ...video, ...quiet, "-an", request.to]);
}

function shrink(request: ShrinkRequest): void {
  const { longSide, shortSide, videoBitrate, framesPerSecond } = VIDEO_PROFILES[request.profile];
  const keyframes = String(framesPerSecond * VIDEO_KEYFRAME_SECONDS);
  const codec = ["-c:v", "libx264", "-profile:v", "high", "-preset", "veryfast"];
  // Like a phone's encoder: one pass, no looking ahead, no B-frames.
  const live = ["-tune", "zerolatency", "-bf", "0", "-sc_threshold", "0"];
  const every = ["-g", keyframes, "-keyint_min", keyframes, "-r", String(framesPerSecond)];
  const limits = ["-maxrate", String(videoBitrate * 1.5), "-bufsize", String(videoBitrate * 2)];
  const rate = ["-b:v", String(videoBitrate), ...limits];
  const size = ["-vf", `scale=${longSide}:${shortSide}:flags=bicubic`, "-pix_fmt", "yuv420p"];
  const rest = ["-movflags", "+faststart", request.to];
  ffmpeg(["-i", request.from, ...size, ...codec, ...live, ...every, ...rate, ...rest]);
}

/** Mean VMAF of a result against the phone's file, both at 1080p. */
function score(request: EncodeRequest): number {
  const log = `${request.to}.json`;
  const result = `[0:v]scale=${FULL_SIZE}:flags=bicubic,setpts=PTS-STARTPTS[a]`;
  const model = `libvmaf=model=version=vmaf_v0.6.1:n_threads=4:log_fmt=json:log_path=${log}`;
  const graph = `${result};[1:v]setpts=PTS-STARTPTS[b];[a][b]${model}`;
  ffmpeg(["-i", request.to, "-i", request.from, "-lavfi", graph, "-f", "null", "-"]);
  return JSON.parse(readFileSync(log, "utf8")).pooled_metrics.vmaf.mean;
}

function megabytes(path: string): number {
  return statSync(path).size / BYTES_PER_MB;
}

function measure(clip: string, options: MeasureOptions): string {
  const { folder } = options;
  const name = basename(clip, extname(clip));
  const filmed = join(folder, `${name}.mp4`);
  filmAsPhone({ from: clip, to: filmed });
  const results = (["default", "high"] as const).map((profile) => {
    const request = { from: filmed, to: join(folder, `${name}-${profile}.mp4`), profile };
    shrink(request);
    const saved = Math.round((1 - megabytes(request.to) / megabytes(filmed)) * 100);
    const vmaf = Math.round(score(request));
    const size = megabytes(request.to).toFixed(1);
    return `${size} MB | ${saved}% | ${vmaf}`;
  });
  const filmedSize = megabytes(filmed).toFixed(1);
  const cells = results.join(" | ");
  return `| ${name} | ${filmedSize} MB | ${cells} |`;
}

function main(): void {
  const clips = process.argv.slice(2);
  if (clips.length === 0) {
    console.error("Usage: node scripts/video/video-sizes.ts <clip>...");
    process.exit(2);
  }
  const folder = mkdtempSync(join(tmpdir(), "video-sizes-"));
  try {
    console.log("| Clip | Filmed | Default | Saved | VMAF | High | Saved | VMAF |");
    console.log("| --- | --- | --- | --- | --- | --- | --- | --- |");
    for (const clip of clips) {
      console.log(measure(clip, { folder }));
    }
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
}

main();
