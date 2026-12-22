import { execFileSync } from "node:child_process";
import { test } from "@playwright/test";
import { clip, tool, type ClipName } from "./clips.ts";
import { shrinkFile } from "./encoder-page.ts";

for (const name of (process.env.ONLY ?? "landscape.mp4").split(",") as ClipName[]) {
  test(name, async ({ page }) => {
    page.on("console", (m) => console.log("CONSOLE", m.text()));
    const file = clip(name);
    await page.goto("/");
    const out = await shrinkFile(page, { file, name });
    console.log(JSON.stringify(out));
    console.log(
      execFileSync(tool("ffprobe"), [
        "-v",
        "error",
        "-count_packets",
        "-show_entries",
        "stream=codec_name,profile,level,pix_fmt,width,height,nb_read_packets,start_time,duration,avg_frame_rate,color_space,color_range,sample_aspect_ratio:stream_tags:format=duration,size,bit_rate:format_tags",
        "-of",
        "compact",
        out.video,
      ]).toString(),
    );
    console.log(
      "progress",
      JSON.stringify(await page.evaluate(() => window.encoderPage.progress.map((p) => p.percent))),
    );
  });
}
