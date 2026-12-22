import { readFileSync, statSync } from "node:fs";
import { type Page, expect } from "@playwright/test";
import { type SavedOutput, shrinkFile } from "./encoder-page.ts";
import {
  type CornerName,
  cornerColours,
  frameTimes,
  keyTimes,
  probeFile,
  topBoxes,
} from "./probe-file.ts";

export const CORNERS: CornerName[] = ["red", "green", "blue", "yellow"];

/** What a phone writes about itself and the place. None of it may reach an output. */
export const SECRETS = [
  "SecretMake",
  "SecretModel",
  "SecretTitle",
  "SecretHandler",
  "SecretSound",
  "59.9139",
];

interface OutcomeOptions {
  file: string;
  name: string;
  args?: Record<string, unknown>;
}

/** The error of an outcome, or "none" when the job produced files. */
export function errorOf(result: SavedOutput | { error: string }): string {
  return "error" in result ? result.error : "none";
}

/** Like shrinkFile, but a refused step comes back as its error name. */
export async function outcome(
  page: Page,
  options: OutcomeOptions,
): Promise<SavedOutput | { error: string }> {
  try {
    return await shrinkFile(page, options as Parameters<typeof shrinkFile>[1]);
  } catch (cause) {
    const message = String((cause as Error).message);
    const json = JSON.parse(message.slice(message.indexOf("{")));
    return { error: String(json.error ?? message) };
  }
}

export function expectSameTimes(actual: number[], wanted: number[]) {
  expect(actual).toHaveLength(wanted.length);
  actual.forEach((time, i) => {
    expect(Math.abs(time - (wanted[i] ?? Number.NaN))).toBeLessThanOrEqual(0.001);
  });
}

/**
 * The rules every output meets. `remux` skips what a copy keeps as the source had it:
 * colour range, size, bytes and key frame spacing.
 */
export function expectDelivery(output: SavedOutput, { remux = false } = {}) {
  const probe = probeFile(output.video);
  const videos = probe.streams.filter((s) => s.codec_type === "video");
  const audios = probe.streams.filter((s) => s.codec_type === "audio");
  expect(probe.streams).toHaveLength(videos.length + audios.length);
  expect(videos).toHaveLength(1);
  expect(audios.length).toBeLessThanOrEqual(1);

  const v = videos[0];
  expect(v.codec_name).toBe("h264");
  expect(v.profile).toBe("High");
  expect(v.level).toBeLessThanOrEqual(41);
  expect(v.pix_fmt).toBe("yuv420p");
  expect(v.color_transfer ?? "bt709").not.toMatch(/2084|b67/);
  if (!remux) {
    expect(v.color_range).toBe("tv");
    expect(v.width).toBe(output.args.width);
    expect(v.height).toBe(output.args.height);
  }
  expect(v.width % 2).toBe(0);
  expect(v.height % 2).toBe(0);
  if (v.sample_aspect_ratio && v.sample_aspect_ratio !== "N/A") {
    expect(v.sample_aspect_ratio).toBe("1:1");
  }
  const side = (v.side_data_list ?? []).find(
    (d: { rotation?: number }) => d.rotation !== undefined,
  );
  const turn = (((side?.rotation ?? 0) % 360) + 360) % 360;
  expect([0, 90, 180, 270]).toContain(turn);

  for (const a of audios) {
    expect(a.codec_name).toBe("aac");
    expect(a.profile).toBe("LC");
    expect(a.channels).toBeLessThanOrEqual(2);
  }

  const boxes = topBoxes(output.video);
  expect(boxes.indexOf("moov")).toBeGreaterThan(-1);
  expect(boxes.indexOf("moov")).toBeLessThan(boxes.indexOf("mdat"));

  if (!remux) {
    const frames = frameTimes(output.video);
    const keys = keyTimes(output.video);
    expect(keys[0] ?? Number.NaN).toBeCloseTo(frames[0] ?? Number.NaN, 3);
    let longest = 0;
    for (let i = 1; i < frames.length; i++) {
      longest = Math.max(longest, (frames[i] ?? 0) - (frames[i - 1] ?? 0));
    }
    for (let i = 1; i < keys.length; i++) {
      expect((keys[i] ?? 0) - (keys[i - 1] ?? 0)).toBeLessThanOrEqual(
        (output.args.keyframeSeconds ?? 2) + longest + 0.001,
      );
    }
    const seconds = Number(probe.format.duration);
    const limit = ((output.args.videoBitrate + output.args.audioBitrate) / 8) * seconds * 1.1;
    expect(statSync(output.video).size).toBeLessThanOrEqual(limit + 64_000);
  }

  const poster = readFileSync(output.poster);
  expect(poster[0]).toBe(0xff);
  expect(poster[1]).toBe(0xd8);
  const image = probeFile(output.poster).streams[0];
  expect(Math.max(image?.width ?? 0, image?.height ?? 0)).toBeLessThanOrEqual(640);
}

/** Video and poster both read upright: red, green, blue, yellow clockwise from the top left. */
/** Clockwise from the top left, for each turn that ffmpeg writes into a file. */
const CORNERS = {
  0: ["red", "green", "blue", "yellow"],
  90: ["green", "blue", "yellow", "red"],
  180: ["blue", "yellow", "red", "green"],
  270: ["yellow", "red", "green", "blue"],
} as const;

export function expectUpright(out: SavedOutput, turn: keyof typeof CORNERS = 0): void {
  expect(cornerColours(out.video)).toEqual(CORNERS[turn]);
  expect(cornerColours(out.poster)).toEqual(CORNERS[turn]);
}

export function expectNoSecrets(
  output: SavedOutput,
  holds: (path: string, text: string) => boolean,
) {
  for (const path of [output.video, output.poster]) {
    for (const secret of SECRETS) {
      expect(holds(path, secret), `${secret} in ${path}`).toBe(false);
    }
  }
}
