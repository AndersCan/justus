import { expect, test, type Page } from "@playwright/test";
import { clip } from "./clips.ts";
import { defaultArgs, pickReadable, shrink, shrinkFile } from "./encoder-page.ts";
import { errorOf } from "./delivery.ts";

const LONG = () => clip("long.mp4");

const progressCount = (page: Page) => page.evaluate(() => window.encoderPage.progress.length);

async function cancel(page: Page, id: string) {
  await page.evaluate(async (wanted) => {
    const encoder = await window.encoderPage.load();
    await encoder.cancelVideo({ id: wanted });
  }, id);
}

/** The names of the videos this browser has files of. */
const storedIds = (page: Page) =>
  page.evaluate(async () => {
    const root = await navigator.storage.getDirectory();
    const work = await root.getDirectoryHandle("video-work", { create: true });
    const ids: string[] = [];
    for await (const session of work.values()) {
      if (session instanceof FileSystemDirectoryHandle) {
        for await (const id of session.keys()) {
          ids.push(id);
        }
      }
    }
    return ids;
  });

const encoderWorker = (page: Page) => {
  const worker = page.workers().at(-1);
  if (!worker) {
    throw new Error("the encoder has not started");
  }
  return worker;
};

async function setQuota(page: Page, bytes: number | undefined) {
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("Storage.overrideQuotaForOrigin", {
    origin: new URL(page.url()).origin,
    ...(bytes === undefined ? {} : { quotaSize: bytes }),
  });
}

test.beforeEach(async ({ page }) => {
  await page.goto("/");
});

test("cancel after first progress, then shrink again", async ({ page }) => {
  const item = await pickReadable(page, LONG());
  const args = defaultArgs(item);
  const job = shrink(page, args);
  await expect.poll(() => progressCount(page), { timeout: 60_000 }).toBeGreaterThan(0);
  await cancel(page, item.id);
  expect(errorOf(await job)).toBe("cancelled");
  expect(errorOf(await shrink(page, args))).toBe("none");
});

test("cancel returns when the decoder hangs, and the video can be shrunk again", async ({
  page,
}) => {
  const item = await pickReadable(page, LONG());
  const args = defaultArgs(item);
  await encoderWorker(page).evaluate(() => {
    VideoDecoder.prototype.decode = () => {
      self.name = "hanging";
    };
    VideoDecoder.prototype.flush = () => new Promise(() => {});
  });
  const job = shrink(page, args);
  await expect.poll(() => encoderWorker(page).evaluate(() => self.name)).toBe("hanging");
  expect(await storedIds(page)).toEqual([item.id]);
  await cancel(page, item.id);
  expect(errorOf(await job)).toBe("cancelled");
  expect(await storedIds(page)).toEqual([]);
  expect(errorOf(await shrink(page, args))).toBe("none");
});

test("a crash removes the running job's files and keeps a finished video", async ({
  page,
  context,
}) => {
  const finished = await pickReadable(page, clip("corners.mp4"));
  expect(errorOf(await shrink(page, defaultArgs(finished)))).toBe("none");
  const running = await pickReadable(page, LONG());
  const job = shrink(page, defaultArgs(running));
  await expect.poll(async () => (await storedIds(page)).length).toBe(2);
  await encoderWorker(page).evaluate(() => {
    setTimeout(() => {
      throw new Error("crash");
    });
  });
  expect(errorOf(await job)).toBe("failed");
  expect(await storedIds(page)).toEqual([finished.id]);

  // Another tab cleans up when it starts, and must leave this one's files.
  const other = await context.newPage();
  await other.goto("/");
  await other.evaluate(() => window.encoderPage.clearLeftovers());
  expect(await storedIds(page)).toEqual([finished.id]);

  await page.evaluate(async (id) => {
    const encoder = await window.encoderPage.load();
    await encoder.releaseVideo({ id });
  }, finished.id);
  expect(await storedIds(page)).toEqual([]);
});

test("halfway, the bytes made so far tell how large the file will be", async ({ page }) => {
  const confetti = await pickReadable(page, clip("confetti.mp4"));
  const result = await shrink(page, defaultArgs(confetti));
  const steps = await page.evaluate(() => window.encoderPage.progress);
  const late = steps.filter(({ percent }) => percent >= 40 && percent < 100);
  const estimates = late.map(({ percent, bytes = 0 }) => (bytes * 100) / percent);
  const size = "bytes" in result ? result.bytes : 0;
  expect(estimates.length).toBeGreaterThan(0);
  expect(Math.min(...estimates) / size).toBeGreaterThan(0.9);
  expect(Math.max(...estimates) / size).toBeLessThan(1.1);
});

test("second shrink while one runs is busy", async ({ page }) => {
  const item = await pickReadable(page, LONG());
  const args = defaultArgs(item);
  const first = shrink(page, args);
  await expect.poll(() => progressCount(page), { timeout: 60_000 }).toBeGreaterThan(0);
  expect(errorOf(await shrink(page, args))).toBe("busy");
  expect(errorOf(await first)).toBe("none");
});

test("release twice, then shrink is unreadable", async ({ page }) => {
  const item = await pickReadable(page, LONG());
  await page.evaluate(async (id) => {
    const encoder = await window.encoderPage.load();
    await encoder.releaseVideo({ id });
    await encoder.releaseVideo({ id });
  }, item.id);
  expect(errorOf(await shrink(page, defaultArgs(item)))).toBe("unreadable");
});

test("progress is whole, rising, spaced, ends at 100", async ({ page }) => {
  const out = await shrinkFile(page, { file: LONG(), name: "long-progress" });
  const steps = await page.evaluate(
    (id) =>
      window.encoderPage.progress
        .filter((p) => p.id === id)
        .map((p) => ({ percent: p.percent, at: p.at })),
    out.item.id,
  );
  const percents = steps.map((s) => s.percent);
  expect(percents.every((p) => Number.isInteger(p))).toBe(true);
  for (let i = 1; i < percents.length; i++) {
    expect(percents[i]).toBeGreaterThan(percents[i - 1] ?? 0);
  }
  expect(percents.at(-1)).toBe(100);
  for (let i = 1; i < steps.length - 1; i++) {
    expect((steps[i]?.at ?? 0) - (steps[i - 1]?.at ?? 0)).toBeGreaterThanOrEqual(240);
  }
});

test("no-space when the quota is small before start", async ({ page }) => {
  await setQuota(page, 1_000_000);
  const item = await pickReadable(page, LONG());
  expect(errorOf(await shrink(page, defaultArgs(item)))).toBe("no-space");
});

test("no-space when the quota drops mid-job", async ({ page }) => {
  const item = await pickReadable(page, LONG());
  const job = shrink(page, defaultArgs(item));
  await expect.poll(() => progressCount(page), { timeout: 60_000 }).toBeGreaterThan(0);
  await setQuota(page, 1_000_000);
  expect(errorOf(await job)).toBe("no-space");
});

test("encoder module loads lazily", async ({ page }) => {
  const urls: string[] = [];
  page.on("request", (request) => urls.push(request.url()));
  await page.reload();
  expect(urls.filter((u) => u.includes("video-worker"))).toEqual([]);
  await pickReadable(page, clip("corners.mp4"));
  console.log(
    "video-worker requests after first pick",
    urls.filter((u) => u.includes("video-worker")).length,
  );
});
