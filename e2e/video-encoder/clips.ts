import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, renameSync } from "node:fs";
import path from "node:path";

/** Source videos, made with ffmpeg when a spec first asks for one and kept for the next run. */
const SOURCES = path.resolve(import.meta.dirname, "../../test-results/video-sources");

/** The ffmpeg tools, from `FFMPEG_DIR` or the path. */
export function tool(name: "ffmpeg" | "ffprobe"): string {
  return path.join(process.env.FFMPEG_DIR ?? "", name);
}

interface Picture {
  size?: string;
  rate?: number;
  seconds?: number;
}

/** A moving test picture with a coloured box in each corner, clockwise from the top left. */
function picture({ size = "1280x720", rate = 30, seconds = 3 }: Picture = {}): string[] {
  const [width = 0, height = 0] = size.split("x").map(Number);
  const edge = Math.round(Math.min(width, height) / 4);
  const box = (color: string, left: number, top: number) =>
    `drawbox=x=${left}:y=${top}:w=${edge}:h=${edge}:color=${color}:t=fill`;
  const boxes = [
    box("red", 0, 0),
    box("lime", width - edge, 0),
    box("blue", width - edge, height - edge),
    box("yellow", 0, height - edge),
  ];
  const source = `testsrc2=size=${size}:rate=${rate}:duration=${seconds}`;
  return ["-f", "lavfi", "-i", [source, ...boxes].join(",")];
}

/** Coloured dots, somewhere else in every frame. */
function confetti(seconds: number): string[] {
  const dots = [1, 2, 3].map((seed) => `255*gt(random(${seed})\\,0.985)`);
  const channels = `geq=r=${dots[0]}:g=${dots[1]}:b=${dots[2]}`;
  const blank = `color=c=black:size=960x540:rate=30:duration=${seconds}`;
  return ["-f", "lavfi", "-i", `${blank},format=gbrp,${channels},scale=1920:1080:flags=neighbor`];
}

const tone = (seconds = 3) => ["-f", "lavfi", "-i", `sine=frequency=440:duration=${seconds}`];
const h264 = ["-c:v", "libx264", "-preset", "veryfast", "-pix_fmt", "yuv420p", "-g", "60"];
const aac = ["-c:a", "aac", "-b:a", "128k", "-ac", "2"];
/** What a phone writes about itself and the place. None of it may reach an output. */
const phoneTags = [
  "-metadata",
  "location=+59.9139+010.7522/",
  "-metadata",
  "make=SecretMake",
  "-metadata",
  "model=SecretModel",
  "-metadata",
  "title=SecretTitle",
  "-metadata:s:v",
  "handler_name=SecretHandler",
  "-metadata:s:a",
  "handler_name=SecretSound",
  "-metadata",
  "creation_time=2025-06-01T10:11:12Z",
  "-movflags",
  "use_metadata_tags",
];

function turned(degrees: number): Clip {
  return { from: "corners.mp4", input: ["-display_rotation", `${degrees}`], args: ["-c", "copy"] };
}

/** The picture of a clip, with a last frame that stays for three seconds. */
function stillEnd(from: string, options: { lastFrame: number }): Clip {
  const duration = `duration=if(eq(N\\,${options.lastFrame})\\,3/TB\\,DURATION)`;
  return { from, args: ["-an", "-c", "copy", "-bsf:v", `setts=${duration}`] };
}

/** 10-bit VP9, which Chrome decodes everywhere, with an HDR transfer curve. */
function hdr(transfer: "arib-std-b67" | "smpte2084"): Clip {
  const color = `setparams=color_primaries=bt2020:color_trc=${transfer}:colorspace=bt2020nc`;
  const vp9 = [
    "-c:v",
    "libvpx-vp9",
    "-profile:v",
    "2",
    "-pix_fmt",
    "yuv420p10le",
    "-cpu-used",
    "8",
  ];
  return { args: [...picture({ seconds: 1 }), "-vf", `format=yuv420p10le,${color}`, ...vp9] };
}

interface Clip {
  /** Another clip that this one is made from. */
  from?: string;
  /** Options for reading `from`. */
  input?: string[];
  args: string[];
}

const variableRate = "select='not(mod(n\\,7))+lt(mod(n\\,5)\\,2)'";
const multichannel = "[1:a]pan=5.1|c0=c0|c1=c0|c2=c0|c3=c0|c4=c0|c5=c0[a]";

const CLIPS = {
  "landscape.mp4": { args: [...picture({ size: "1920x1080" }), ...tone(), ...h264, ...aac] },
  "full-hd.mp4": {
    args: [
      ...picture({ size: "1920x1080", seconds: 8 }),
      ...tone(8),
      ...h264,
      "-b:v",
      "16M",
      ...aac,
    ],
  },
  // As a phone's share sheet or a website sends it: the index comes first.
  "index-first.mp4": {
    args: [...picture({ seconds: 10 }), ...tone(10), ...h264, ...aac, "-movflags", "+faststart"],
  },
  "index-last.mp4": { args: [...picture({ seconds: 10 }), ...tone(10), ...h264, ...aac] },
  // A screen recording gets no new frames while nothing moves, so its last one stays long.
  "still-end.mp4": stillEnd("fps60.mp4", { lastFrame: 179 }),
  "short-sound.mp4": { args: [...picture({ seconds: 10 }), ...tone(7), ...h264, ...aac] },
  "ten-seconds.webm": {
    args: [...picture({ size: "640x360", seconds: 10 }), "-c:v", "libvpx-vp9", "-cpu-used", "8"],
  },
  "corners.mp4": { args: [...picture(), ...tone(), ...h264, ...aac] },
  "turned-0.mp4": turned(0),
  "turned-90.mp4": turned(90),
  "turned-180.mp4": turned(180),
  "turned-270.mp4": turned(270),
  "silent.mp4": { args: [...picture(), ...h264] },
  "fps60.mp4": { args: [...picture({ rate: 60 }), ...tone(), ...h264, ...aac] },
  "fps24.mp4": { args: [...picture({ rate: 24 }), ...tone(), ...h264, ...aac] },
  "variable.mp4": { args: [...picture(), "-vf", variableRate, "-fps_mode", "vfr", ...h264] },
  // Dots that jump about, like confetti: no rate keeps this small, so the picture has to shrink.
  "confetti.mp4": {
    args: [...confetti(6), ...h264, "-b:v", "40M"],
  },
  "odd.webm": { args: [...picture({ size: "641x359" }), "-c:v", "libvpx-vp9", "-cpu-used", "8"] },
  // So few bytes that an encoder's first try comes out larger.
  "tiny.webm": {
    args: [...picture({ size: "320x240", seconds: 2 }), "-c:v", "libvpx-vp9", "-b:v", "60k"],
  },
  // It fits as it is, and a copy has to stay as small.
  "tiny.mp4": {
    args: [...picture({ size: "176x144", seconds: 4 }), ...tone(4), ...h264, "-crf", "35", ...aac],
  },
  "hevc.mp4": { args: [...picture(), "-c:v", "libx265", "-preset", "ultrafast", "-tag:v", "hvc1"] },
  "opus.mp4": { args: [...picture(), ...tone(), ...h264, "-c:a", "libopus"] },
  "surround.mp4": {
    args: [
      ...picture(),
      ...tone(),
      ...["-filter_complex", multichannel, "-map", "0:v", "-map", "[a]"],
      ...h264,
      ...["-c:a", "aac", "-b:a", "256k"],
    ],
  },
  "tagged.mp4": { args: [...picture(), ...tone(), ...h264, ...aac, ...phoneTags] },
  // A copy from the middle of a keyframe group: the file holds more than a player shows.
  "trimmed.mp4": { from: "corners.mp4", input: ["-ss", "0.7"], args: ["-t", "1.5", "-c", "copy"] },
  // One picture stays for two seconds, and the shown part starts in the middle of it. The sound
  // cannot be copied, so where the browser can encode it, it is cut as well.
  "trimmed-still.mp4": {
    from: "still.mp4",
    input: ["-ss", "1"],
    args: ["-c", "copy"],
  },
  "still.mp4": {
    args: [...picture(), "-vf", "select='eq(n,0)+gte(t,2)'", "-fps_mode", "vfr", ...h264],
  },
  "protected.mp4": {
    args: [
      ...picture({ seconds: 1 }),
      ...h264,
      ...["-encryption_scheme", "cenc-aes-ctr"],
      ...["-encryption_key", "76a6c65c5ea762046bd749a2e632ccbb"],
      ...["-encryption_kid", "a7e61c373e219033c21091fa607bf3b8"],
    ],
  },
  "fade-in.mp4": { args: [...picture(), "-vf", "fade=in:st=0.5:d=0.2", ...h264] },
  "hlg.webm": hdr("arib-std-b67"),
  "pq.webm": hdr("smpte2084"),
  "long.mp4": {
    args: [...picture({ size: "1920x1080", seconds: 30 }), ...tone(30), ...h264, ...aac],
  },
} satisfies Record<string, Clip>;

export type ClipName = keyof typeof CLIPS;

export function clip(name: ClipName): string {
  const { args, from, input = [] }: Clip = CLIPS[name];
  const reads = from ? [...input, "-i", clip(from as ClipName)] : [];
  return makeOnce(name, [...reads, ...args]);
}

/** A 4K file of about this size: noise, which an encoder cannot shrink. */
export function largeClip(megabytes: number): string {
  const seconds = 20;
  const rate = Math.round((megabytes * 8) / seconds);
  const noise = `testsrc2=size=3840x2160:rate=30:duration=${seconds},noise=alls=60:allf=t`;
  const constant = `nal-hrd=cbr:filler=1:force-cfr=1`;
  return makeOnce(`large-${megabytes}.mp4`, [
    "-f",
    "lavfi",
    "-i",
    noise,
    ...tone(seconds),
    ...h264,
    "-preset",
    "ultrafast",
    "-b:v",
    `${rate}M`,
    "-minrate",
    `${rate}M`,
    "-maxrate",
    `${rate}M`,
    "-bufsize",
    `${rate}M`,
    "-x264-params",
    constant,
    ...aac,
  ]);
}

function makeOnce(name: string, args: string[]): string {
  const file = path.join(SOURCES, name);
  if (existsSync(file)) {
    return file;
  }
  mkdirSync(SOURCES, { recursive: true });
  const partial = path.join(SOURCES, `partial-${name}`);
  execFileSync(tool("ffmpeg"), ["-hide_banner", "-loglevel", "error", "-y", ...args, partial]);
  renameSync(partial, file);
  return file;
}
