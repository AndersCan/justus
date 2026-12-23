/** The size a person reads before a video is added, against the file the app then makes. */
import { expect, test } from "@playwright/test";
import { offerSizes, planVideo, toShrinkArgs } from "../../apps/web/src/add-video/video-plan.ts";
import { clip } from "./clips.ts";
import { pickReadable, shrinkFile } from "./encoder-page.ts";

/** The size limit of a copy leaves the encoder a tenth over its rate, so the size shown may be that far off. */
const MOST_OFF = 0.1;

const SHRUNK = [
  { file: "full-hd.mp4", quality: "default" },
  { file: "long.mp4", quality: "high" },
] as const;

for (const { file, quality } of SHRUNK) {
  test(`${file} at ${quality} comes out as large as was shown before`, async ({ page }) => {
    await page.goto("/");
    const picked = await pickReadable(page, clip(file));
    const offer = offerSizes(picked);
    const shown = "sizes" in offer ? offer.sizes[quality] : undefined;
    if (shown === undefined) {
      throw new Error(`no size is shown for ${file} at ${quality}`);
    }
    const { bytes } = await shrinkFile(page, {
      file: clip(file),
      name: `estimate-${quality}`,
      args: toShrinkArgs(planVideo(picked, { quality }), { id: picked.id, mode: "encode" }),
    });
    expect(Math.abs(bytes / shown - 1)).toBeLessThan(MOST_OFF);
  });
}
