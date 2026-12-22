import { execFileSync } from "node:child_process";
import { closeSync, openSync, readFileSync, readSync, statSync } from "node:fs";
import { tool } from "./clips.ts";

function run(name: "ffmpeg" | "ffprobe", args: string[]): string {
  return execFileSync(tool(name), ["-hide_banner", "-v", "error", ...args], {
    maxBuffer: 1 << 28,
  }).toString();
}

/** ffprobe JSON with packet counts, stream side data and tags. */
export interface Probe {
  streams: Array<Record<string, any>>;
  format: Record<string, any>;
}

export function probeFile(path: string): Probe {
  return JSON.parse(
    run("ffprobe", [
      "-count_packets",
      "-show_streams",
      "-show_format",
      "-of",
      "json",
      path,
    ]),
  );
}

/** Presentation times of the video packets, sorted. */
export function frameTimes(path: string): number[] {
  const out = run("ffprobe", [
    "-select_streams",
    "v:0",
    "-show_entries",
    "packet=pts_time",
    "-of",
    "csv=p=0",
    path,
  ]);
  return out
    .split("\n")
    .filter(Boolean)
    .map(Number)
    .sort((a, b) => a - b);
}

/** Presentation times of the key packets, in file order. */
export function keyTimes(path: string): number[] {
  const out = run("ffprobe", [
    "-select_streams",
    "v:0",
    "-show_entries",
    "packet=pts_time,flags",
    "-of",
    "csv=p=0",
    path,
  ]);
  return out
    .split("\n")
    .filter(Boolean)
    .map((line) => line.split(","))
    .filter(([, flags]) => flags?.includes("K"))
    .map(([time]) => Number(time));
}

/** Frames ffmpeg decodes from the first video stream. */
export function decodedFrames(path: string): number {
  const out = run("ffprobe", [
    "-count_frames",
    "-select_streams",
    "v:0",
    "-show_entries",
    "stream=nb_read_frames",
    "-of",
    "csv=p=0",
    path,
  ]);
  return Number(out.trim());
}

const NAMES = {
  red: [255, 0, 0],
  green: [0, 255, 0],
  blue: [0, 0, 255],
  yellow: [255, 255, 0],
} as const;

export type CornerName = keyof typeof NAMES;

const SIDE = 160;
const PATCH = 8;
const INSET = 4;

/**
 * The colour of each corner of the first frame, clockwise from the top left, as shown
 * (autorotate applied). The frame is scaled to a square, which keeps the corners in place.
 */
export function cornerColours(path: string): CornerName[] {
  const raw = execFileSync(
    tool("ffmpeg"),
    [
      "-hide_banner",
      "-v",
      "error",
      "-i",
      path,
      "-frames:v",
      "1",
      "-vf",
      `scale=${SIDE}:${SIDE}`,
      "-f",
      "rawvideo",
      "-pix_fmt",
      "rgb24",
      "-",
    ],
    { maxBuffer: 1 << 24 },
  );
  const far = SIDE - INSET - PATCH;
  const corners = [
    [INSET, INSET],
    [far, INSET],
    [far, far],
    [INSET, far],
  ];
  return corners.map(([x0, y0]) => {
    const sum = [0, 0, 0];
    for (let y = y0; y < y0 + PATCH; y++) {
      for (let x = x0; x < x0 + PATCH; x++) {
        for (let c = 0; c < 3; c++) {
          sum[c] += raw[(y * SIDE + x) * 3 + c] ?? 0;
        }
      }
    }
    const mean = sum.map((total) => total / (PATCH * PATCH));
    let best: CornerName = "red";
    let bestDistance = Number.POSITIVE_INFINITY;
    for (const name of Object.keys(NAMES) as CornerName[]) {
      const distance = NAMES[name].reduce((d, v, c) => d + (v - mean[c]) ** 2, 0);
      if (distance < bestDistance) {
        best = name;
        bestDistance = distance;
      }
    }
    return best;
  });
}

/** Mean luma of the first frame, 0 to 255. */
export function meanLuma(path: string): number {
  const raw = execFileSync(
    tool("ffmpeg"),
    [
      "-hide_banner",
      "-v",
      "error",
      "-i",
      path,
      "-frames:v",
      "1",
      "-vf",
      "scale=64:64",
      "-f",
      "rawvideo",
      "-pix_fmt",
      "gray",
      "-",
    ],
    { maxBuffer: 1 << 20 },
  );
  let total = 0;
  for (const value of raw) {
    total += value;
  }
  return total / raw.length;
}

/** Top-level MP4 box types, in file order. */
export function topBoxes(path: string): string[] {
  const size = statSync(path).size;
  const fd = openSync(path, "r");
  const boxes: string[] = [];
  try {
    const head = Buffer.alloc(16);
    let at = 0;
    while (at + 8 <= size) {
      readSync(fd, head, 0, 16, at);
      let length = head.readUInt32BE(0);
      const type = head.toString("latin1", 4, 8);
      let headerLength = 8;
      if (length === 1) {
        length = Number(head.readBigUInt64BE(8));
        headerLength = 16;
      } else if (length === 0) {
        length = size - at;
      }
      boxes.push(type);
      if (length < headerLength) {
        break;
      }
      at += length;
    }
  } finally {
    closeSync(fd);
  }
  return boxes;
}

/** True when the file's bytes contain this text, as metadata would store it. */
export function holdsText(path: string, text: string): boolean {
  return readFileSync(path).includes(Buffer.from(text, "utf8"));
}
