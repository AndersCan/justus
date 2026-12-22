import path from "node:path";
import type { Page } from "@playwright/test";
import {
  isVideoEncoderFailure,
  type PickedVideo,
  type PickedVideoItem,
  type ShrinkVideoArgs,
  type ShrinkVideoResult,
} from "../../packages/core/src/media/video-encoder.ts";

const SAVED = path.resolve(import.meta.dirname, "../../test-results/video-out");

/** Opens the page and picks these files, as a person would in the file dialog. */
export async function pickFiles(page: Page, files: string[]): Promise<PickedVideoItem[]> {
  await page.locator("input").setInputFiles(files);
  const { items } = await page.evaluate(async (limit) => {
    const encoder = await window.encoderPage.load();
    return encoder.pickVideos({ limit });
  }, files.length);
  return items;
}

export async function pickReadable(page: Page, file: string): Promise<PickedVideo> {
  const [item] = await pickFiles(page, [file]);
  if (!item || isVideoEncoderFailure(item)) {
    throw new Error(`${path.basename(file)} was refused: ${JSON.stringify(item)}`);
  }
  return item;
}

/** The default profile for this source, never larger than it is. */
export function defaultArgs(item: PickedVideo): ShrinkVideoArgs {
  const scale = Math.min(
    1,
    720 / Math.min(item.width, item.height),
    1280 / Math.max(item.width, item.height),
  );
  const even = (length: number) => 2 * Math.round((length * scale) / 2);
  const width = even(item.width);
  const height = even(item.height);
  return {
    id: item.id,
    mode: "encode",
    width,
    height,
    videoBitrate: Math.round((2_500_000 * width * height) / (1280 * 720)),
    audioBitrate: 96_000,
    maxFps: 30,
    keyframeSeconds: 2,
  };
}

export function shrink(page: Page, args: ShrinkVideoArgs): Promise<ShrinkVideoResult> {
  return page.evaluate(async (wanted) => {
    const encoder = await window.encoderPage.load();
    return encoder.shrinkVideo(wanted);
  }, args);
}

export interface SavedOutput {
  item: PickedVideo;
  args: ShrinkVideoArgs;
  bytes: number;
  encoder: string;
  elapsedMs: number;
  /** On this machine's disk. */
  video: string;
  poster: string;
  /** `ok`, or why the backend would refuse the file. */
  verdict: string;
}

/** Picks, shrinks and copies the output here. Throws when any step is refused. */
export async function shrinkFile(
  page: Page,
  options: { file: string; name: string; args?: Partial<ShrinkVideoArgs> },
): Promise<SavedOutput> {
  const item = await pickReadable(page, options.file);
  const args = { ...defaultArgs(item), ...options.args };
  const result = await shrink(page, args);
  if (isVideoEncoderFailure(result)) {
    throw new Error(`${options.name} failed: ${JSON.stringify(result)}`);
  }
  const video = `${options.name}.mp4`;
  const poster = `${options.name}.jpg`;
  await page.evaluate(
    async (saves) => {
      for (const save of saves) {
        await window.encoderPage.save(save.path, save.name);
      }
    },
    [
      { path: result.path, name: video },
      { path: result.posterPath, name: poster },
    ],
  );
  const verdict = await page.evaluate(async (path) => {
    const answer = await window.encoderPage.validate(path);
    return answer.ok ? "ok" : answer.reason;
  }, result.path);
  const { bytes, encoder, elapsedMs } = result;
  const saved = { video: path.join(SAVED, video), poster: path.join(SAVED, poster) };
  return { item, args, bytes, encoder, elapsedMs, verdict, ...saved };
}
