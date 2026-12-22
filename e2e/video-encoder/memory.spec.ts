import { readFileSync } from "node:fs";
import { expect, test, type Browser, type Page } from "@playwright/test";
import { largeClip } from "./clips.ts";
import { shrinkFile } from "./encoder-page.ts";

const SMALL_MB = 150;
const LARGE_MB = Number(process.env.VIDEO_MEMORY_MB ?? 600);
/**
 * Decoding and drawing 4K without a graphics card takes about 900 MB whatever the file, so the
 * spec looks at what a larger file adds.
 */
const MAX_EXTRA_MB = 250;
const SAMPLE_MS = 200;
const KB_PER_MB = 1024;

test.skip(process.platform !== "linux", "reads /proc");

/** Memory of every Chrome process, with shared pages counted once. */
async function chromeMegabytes(browser: Browser): Promise<number> {
  const session = await browser.newBrowserCDPSession();
  const { processInfo } = await session.send("SystemInfo.getProcessInfo");
  await session.detach();
  const sizes = processInfo.map(({ id }) => {
    try {
      const rollup = readFileSync(`/proc/${id}/smaps_rollup`, "utf8");
      return Number(/^Pss:\s+(\d+)/m.exec(rollup)?.[1] ?? 0);
    } catch {
      return 0;
    }
  });
  return sizes.reduce((sum, size) => sum + size, 0) / KB_PER_MB;
}

/** How much more memory Chrome uses at its worst while it shrinks a file. */
async function growthMegabytes(
  page: Page,
  { browser, megabytes }: { browser: Browser; megabytes: number },
): Promise<number> {
  const file = largeClip(megabytes);
  await page.goto("/");
  await page.evaluate(() => window.encoderPage.load());
  const before = await chromeMegabytes(browser);
  let peak = before;
  let isOver = false;
  const sampling = (async () => {
    while (!isOver) {
      peak = Math.max(peak, await chromeMegabytes(browser));
      await new Promise((resolve) => setTimeout(resolve, SAMPLE_MS));
    }
  })();
  const output = await shrinkFile(page, { file, name: "large" }).finally(() => (isOver = true));
  await sampling;
  const growth = Math.round(peak - before);
  console.log(`source ${megabytes} MB, ${output.elapsedMs} ms, memory +${growth} MB`);
  return growth;
}

test("a larger source takes no more memory", async ({ page, browser }) => {
  test.setTimeout(1_800_000);
  const small = await growthMegabytes(page, { browser, megabytes: SMALL_MB });
  const large = await growthMegabytes(page, { browser, megabytes: LARGE_MB });
  expect(large - small).toBeLessThan(MAX_EXTRA_MB);
});
