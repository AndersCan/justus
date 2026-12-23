import { execFileSync } from "node:child_process";
import { closeSync, openSync, readFileSync, readSync, statSync } from "node:fs";
import { tool } from "./clips.ts";

type ToolName = "ffmpeg" | "ffprobe";

interface ToolRun {
  name: ToolName;
  args: string[];
}

const run = (options: ToolRun): string =>
  execFileSync(tool(options.name), ["-hide_banner", "-v", "error", ...options.args], {
    maxBuffer: 1 << 28,
  }).toString();

/** ffprobe JSON with packet counts, stream side data and tags. */
/** One track, as ffprobe names its fields. */
export interface ProbedStream {
  codec_type: string;
  codec_name: string;
  profile: string;
  level: number;
  pix_fmt: string;
  color_transfer?: string;
  color_range?: string;
  width: number;
  height: number;
  channels?: number;
  sample_aspect_ratio?: string;
  side_data_list?: { rotation?: number }[];
  tags?: Record<string, string>;
}

export interface Probe {
  streams: ProbedStream[];
  format: { duration: string; tags?: Record<string, string> };
}

export const probeFile = (path: string): Probe =>
  JSON.parse(
    run({
      name: "ffprobe",
      args: ["-count_packets", "-show_streams", "-show_format", "-of", "json", path],
    }),
  );

/** Presentation times of the video packets, sorted. */
export const frameTimes = (path: string): number[] => {
  const out = run({
    name: "ffprobe",
    args: ["-select_streams", "v:0", "-show_entries", "packet=pts_time", "-of", "csv=p=0", path],
  });
  const times: number[] = [];
  for (const line of out.split("\n")) {
    if (line) {
      times.push(Number(line));
    }
  }
  return times.sort((a, b) => a - b);
};

/** Presentation times of the key packets, in file order. */
export const keyTimes = (path: string): number[] => {
  const out = run({
    name: "ffprobe",
    args: [
      "-select_streams",
      "v:0",
      "-show_entries",
      "packet=pts_time,flags",
      "-of",
      "csv=p=0",
      path,
    ],
  });
  const times: number[] = [];
  for (const line of out.split("\n")) {
    if (!line) {
      continue;
    }
    const [time, flags] = line.split(",");
    if (flags?.includes("K")) {
      times.push(Number(time));
    }
  }
  return times;
};

/** Frames ffmpeg decodes from the first video stream. */
export const decodedFrames = (path: string): number => {
  const out = run({
    name: "ffprobe",
    args: [
      "-count_frames",
      "-select_streams",
      "v:0",
      "-show_entries",
      "stream=nb_read_frames",
      "-of",
      "csv=p=0",
      path,
    ],
  });
  return Number(out.trim());
};

export const CORNER_NAMES = ["red", "green", "blue", "yellow"] as const;

export type CornerName = (typeof CORNER_NAMES)[number];

const NAMES: Record<CornerName, readonly number[]> = {
  red: [255, 0, 0],
  green: [0, 255, 0],
  blue: [0, 0, 255],
  yellow: [255, 255, 0],
};

const SIDE = 160;
const PATCH = 8;
const INSET = 4;

/**
 * The colour of each corner of the first frame, clockwise from the top left, as shown
 * (autorotate applied). The frame is scaled to a square, which keeps the corners in place.
 */
export const cornerColours = (path: string): CornerName[] => {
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
  const found: CornerName[] = [];
  for (const [x0, y0] of corners) {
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
    for (const name of CORNER_NAMES) {
      const distance = NAMES[name].reduce((d, v, c) => d + (v - (mean[c] ?? 0)) ** 2, 0);
      if (distance < bestDistance) {
        best = name;
        bestDistance = distance;
      }
    }
    found.push(best);
  }
  return found;
};

/** Mean luma of the first frame, 0 to 255. */
export const meanLuma = (path: string): number => {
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
  for (const sample of raw) {
    total += sample;
  }
  return total / raw.length;
};

/** Top-level MP4 box types, in file order. */
export const topBoxes = (path: string): string[] => {
  const size = statSync(path).size;
  const handle = openSync(path, "r");
  const boxes: string[] = [];
  try {
    const head = Buffer.alloc(16);
    let at = 0;
    while (at + 8 <= size) {
      readSync(handle, head, 0, 16, at);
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
    closeSync(handle);
  }
  return boxes;
};

/** True when the file's bytes contain this text, as metadata would store it. */
export const holdsText = (path: string, text: string): boolean =>
  readFileSync(path).includes(Buffer.from(text, "utf8"));

export interface StoredPacket {
  position: number;
  size: number;
  isKey: boolean;
}

interface PacketsOptions {
  track: "v" | "a";
}

/** Where each packet of the picture (`v`) or the sound (`a`) lies in the file. */
export function packets(path: string, options: PacketsOptions): StoredPacket[] {
  const entries = ["-select_streams", options.track, "-show_entries", "packet=pos,size,flags"];
  const list = run({ name: "ffprobe", args: [...entries, "-of", "json", path] });
  const stored = JSON.parse(list).packets as { pos: string; size: string; flags: string }[];
  return stored.map(({ pos, size, flags }) => ({
    position: Number(pos),
    size: Number(size),
    isKey: flags.includes("K"),
  }));
}
