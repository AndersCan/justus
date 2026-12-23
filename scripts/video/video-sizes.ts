/** Prints what the video profiles save and cost per clip; how to run it is in docs/adr/0005-video-format-and-playback.md. */
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, extname, join } from "node:path";
import { parseArgs } from "node:util";
import { VIDEO_KEYFRAME_SECONDS, VIDEO_PROFILES } from "../../packages/core/src/video/profiles.ts";
import { type ChromeEncoder, openChromeEncoder } from "./chrome-encoder.ts";

const SECONDS = 20;
const FULL_SIZE = "1920:1080";
/** Frames a second at which a result is compared with the filmed file. */
const SCORED_FPS = 30;
const BYTES_PER_MB = 1_000_000;

/** What a phone films, by the name `--filmed` takes. Rates are HEVC, in Mbit/s. */
const FILMED = {
  "1080p30": { size: FULL_SIZE, fps: 30, megabits: 8 },
  "4k30": { size: "3840:2160", fps: 30, megabits: 23 },
  "4k60": { size: "3840:2160", fps: 60, megabits: 53 },
} as const;

const PROFILES = ["default", "high"] as const;

interface EncodeRequest {
  from: string;
  to: string;
}

interface ShrinkRequest extends EncodeRequest {
  profile: keyof typeof VIDEO_PROFILES;
}

interface FilmRequest extends EncodeRequest {
  filmed: keyof typeof FILMED;
}

interface MeasureOptions {
  filmed: keyof typeof FILMED;
  /** Where the encodes go. */
  folder: string;
  /** Scored beside x264 when it is there. */
  chrome?: ChromeEncoder;
}

interface ChromeOptions {
  folder: string;
  chrome: ChromeEncoder;
}

interface TableRow {
  name: string;
  /** From the filmed file to each profile's result. */
  results: readonly EncodeRequest[];
}

function ffmpeg(args: readonly string[]): void {
  const quiet = ["-hide_banner", "-loglevel", "error", "-y"];
  execFileSync("ffmpeg", [...quiet, ...args], { stdio: "inherit" });
}

/** The clip as a phone would film it, in HEVC without sound. */
function filmAsPhone(request: FilmRequest): void {
  const { size, fps, megabits } = FILMED[request.filmed];
  const fill = `scale=${size}:force_original_aspect_ratio=increase:flags=bicubic`;
  const filter = `fps=${fps},${fill},crop=${size},format=yuv420p`;
  const peak = megabits * 1.5;
  const buffer = megabits * 2;
  const rate = ["-b:v", `${megabits}M`, "-maxrate", `${peak}M`, "-bufsize", `${buffer}M`];
  const video = ["-vf", filter, "-c:v", "libx265", "-preset", "medium", ...rate];
  const quiet = ["-x265-params", "log-level=error"];
  ffmpeg(["-i", request.from, "-t", String(SECONDS), ...video, ...quiet, "-an", request.to]);
}

/** Chrome on Linux cannot read HEVC, so it gets this H.264 copy, which looks the same. */
function copyForChrome(request: EncodeRequest): void {
  const codec = ["-c:v", "libx264", "-preset", "veryfast", "-crf", "6"];
  ffmpeg(["-i", request.from, ...codec, request.to]);
}

function shrink(request: ShrinkRequest): void {
  const { longSide, shortSide, videoBitrate, framesPerSecond } = VIDEO_PROFILES[request.profile];
  const keyframes = String(framesPerSecond * VIDEO_KEYFRAME_SECONDS);
  const codec = ["-c:v", "libx264", "-profile:v", "high", "-preset", "veryfast"];
  // Like a phone's encoder: one pass, no looking ahead, no B-frames.
  const live = ["-tune", "zerolatency", "-bf", "0", "-sc_threshold", "0"];
  const every = ["-g", keyframes, "-keyint_min", keyframes];
  const limits = ["-maxrate", String(videoBitrate * 1.5), "-bufsize", String(videoBitrate * 2)];
  const rate = ["-b:v", String(videoBitrate), ...limits];
  const filter = `fps=${framesPerSecond},scale=${longSide}:${shortSide}:flags=bicubic`;
  const size = ["-vf", filter, "-pix_fmt", "yuv420p"];
  const rest = ["-movflags", "+faststart", request.to];
  ffmpeg(["-i", request.from, ...size, ...codec, ...live, ...every, ...rate, ...rest]);
}

/** Mean VMAF of a result against the phone's file, both at 1080p and 30 frames a second. */
function score(request: EncodeRequest): number {
  const log = `${request.to}.json`;
  const result = `[0:v]scale=${FULL_SIZE}:flags=bicubic,setpts=PTS-STARTPTS[a]`;
  const model = `libvmaf=model=version=vmaf_v0.6.1:n_threads=4:log_fmt=json:log_path=${log}`;
  const filmed = `[1:v]fps=${SCORED_FPS},scale=${FULL_SIZE}:flags=bicubic,setpts=PTS-STARTPTS[b]`;
  const graph = `${result};${filmed};[a][b]${model}`;
  ffmpeg(["-i", request.to, "-i", request.from, "-lavfi", graph, "-f", "null", "-"]);
  return JSON.parse(readFileSync(log, "utf8")).pooled_metrics.vmaf.mean;
}

function megabytes(path: string): number {
  return statSync(path).size / BYTES_PER_MB;
}

/** One table row per encoder. */
async function measure(clip: string, options: MeasureOptions): Promise<string[]> {
  const { folder, filmed, chrome } = options;
  const name = basename(clip, extname(clip));
  const film = join(folder, `${name}.mp4`);
  filmAsPhone({ from: clip, to: film, filmed });
  const results = PROFILES.map((profile) => {
    const request = { from: film, to: join(folder, `${name}-${profile}.mp4`), profile };
    shrink(request);
    return request;
  });
  const rows = [tableRow({ name, results })];
  if (chrome) {
    const made = await shrinkInChrome(film, { folder, chrome });
    rows.push(tableRow({ name: `${name}, Chrome`, results: made }));
  }
  return rows;
}

async function shrinkInChrome(film: string, options: ChromeOptions): Promise<EncodeRequest[]> {
  const { folder, chrome } = options;
  const copy = join(folder, "for-chrome.mp4");
  copyForChrome({ from: film, to: copy });
  const made: EncodeRequest[] = [];
  // In order: one encode at a time, so each has the whole machine.
  for (const profile of PROFILES) {
    const name = `${basename(film, ".mp4")}-${profile}-chrome`;
    made.push({ from: film, to: await chrome.shrink({ from: copy, name, profile }) });
  }
  return made;
}

function tableRow(row: TableRow): string {
  const cells = row.results.map((request) => {
    const saved = Math.round((1 - megabytes(request.to) / megabytes(request.from)) * 100);
    const size = megabytes(request.to).toFixed(1);
    const vmaf = score(request).toFixed(1);
    return `${size} MB | ${saved}% | ${vmaf}`;
  });
  const filmed = megabytes(row.results[0].from).toFixed(1);
  return ["", row.name, `${filmed} MB`, ...cells, ""].join(" | ").trim();
}

function isFilmed(name: string): name is keyof typeof FILMED {
  return Object.hasOwn(FILMED, name);
}

async function main(): Promise<void> {
  const { values, positionals: clips } = parseArgs({
    allowPositionals: true,
    options: {
      filmed: { type: "string", default: "1080p30" },
      chrome: { type: "string" },
    },
  });
  const { filmed } = values;
  if (clips.length === 0 || !isFilmed(filmed)) {
    const names = Object.keys(FILMED).join("|");
    console.error(`Usage: video-sizes.ts [--filmed=${names}] [--chrome=<path>] <clip>...`);
    process.exit(2);
  }
  const folder = mkdtempSync(join(tmpdir(), "video-sizes-"));
  try {
    const chrome = values.chrome ? await openChromeEncoder(values.chrome) : undefined;
    console.log("| Clip | Filmed | Default | Saved | VMAF | High | Saved | VMAF |");
    console.log("| --- | --- | --- | --- | --- | --- | --- | --- |");
    // In order: one encode at a time, and each clip overwrites the copy made for Chrome.
    for (const clip of clips) {
      const rows = await measure(clip, { folder, filmed, ...(chrome ? { chrome } : {}) });
      console.log(rows.join("\n"));
    }
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
  // Chrome and its page's server would keep the script open.
  process.exit();
}

await main();
