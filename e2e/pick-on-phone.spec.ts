/**
 * The phone apps' own picker shows photos and videos together. The app around the page is
 * played by the spec; the album, the worklet and the photo's files are real.
 *
 *   pnpm test:e2e e2e/pick-on-phone.spec.ts
 */
import { copyFileSync, rmSync } from "node:fs";
import { resolve } from "node:path";
import { expect, test } from "@playwright/test";
import { openAlbum } from "./add-photos.js";
import { copyText } from "./copy.js";
import { actAsPhoneApp } from "./phone-app.js";

const party = {
  kind: "video",
  id: "party",
  name: "party.mov",
  bytes: 120_000_000,
  sha256: "ab".repeat(32),
  durationMs: 60_000,
  width: 1920,
  height: 1080,
  rotation: 0,
  codec: "hvc1",
  fps: 30,
  bitrate: 16_000_000,
  hdr: false,
  audioCodec: "mp4a",
  audioChannels: 2,
  hasTrimEdit: false,
  canEncode: { short720: true, short1080: true },
};
/** Four hours: over 4 GB even as the smaller copy. */
const tooBig = {
  ...party,
  id: "long",
  name: "long.mov",
  durationMs: 14_400_000,
  bytes: 9_000_000_000,
};

/** The three files an app stages for one photo, where the worklet may read them. */
function stagePhoto() {
  const [path, thumb, original] = ["display", "thumb", "original"].map((copy) => {
    const file = resolve(".dev-e2e/cache", `picked-${copy}.jpg`);
    copyFileSync(resolve("e2e/fixtures/share-in/share-a.jpg"), file);
    return file;
  });
  return { kind: "photo", path, thumb, original, name: `picked-${Date.now()}.jpg` };
}

test("one button picks photos and videos on a phone, and one list shows them going in", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  let answerPick: (items: object[]) => void = () => {};
  let endShrink: () => void = () => {};
  const asked: unknown[] = [];
  await actAsPhoneApp(page, {
    "media.pickMedia": (args) => {
      asked.push(args);
      return new Promise((done) => {
        answerPick = (items) => done({ items });
      });
    },
    "media.shrinkVideo": () =>
      new Promise((done) => {
        endShrink = () => done({ error: "cancelled" });
      }),
    "media.cancelVideo": () => {
      endShrink();
      return {};
    },
    "media.releaseVideo": () => ({}),
  });
  const album = await openAlbum(page);
  const before = await page.locator("figure img").count();
  const add = page.locator("[data-add-photos]");
  await expect(add).toContainText(copyText("gallery.add_photos_or_videos"));

  await add.click();
  await expect(page.getByText(copyText("video_add.reading"))).toBeVisible();
  expect(asked).toEqual([{ limit: 200, photosOnly: false }]);
  const photo = stagePhoto();
  try {
    answerPick([party, photo, tooBig]);
    await expect(page.getByText(copyText("video_add.reading"))).toBeHidden();

    const rows = page.locator("[data-add-row]");
    await expect(rows).toHaveCount(3);
    await expect(rows.nth(0)).toContainText(copyText("add_photos.added_a_photo_to", { album }));
    await expect(page.locator("figure img")).toHaveCount(before + 1, { timeout: 20_000 });
    const video = rows.filter({ hasText: "party.mov" });
    await expect(video.getByRole("switch")).toBeVisible();
    await expect(
      page.getByText(copyText("gallery.adding", { current: 2, total: 3 })),
    ).toBeVisible();

    await video
      .getByRole("button", { name: copyText("video_add.cancel_name", { name: "party.mov" }) })
      .click();
    await expect(rows.filter({ hasText: "long.mov" })).toContainText(
      copyText("video_add.too_big", {
        size: copyText("lightbox.video_size_gb", { gigabytes: "4.0" }),
      }),
    );
    await expect(rows).toHaveCount(2);
    for (const row of ["long.mov", copyText("add_photos.added_a_photo_to", { album })]) {
      await rows
        .filter({ hasText: row })
        .getByRole("button", { name: copyText("gallery.dismiss") })
        .click();
    }
    await expect(rows).toHaveCount(0);
  } finally {
    for (const file of [photo.path, photo.thumb, photo.original]) {
      if (file) rmSync(file, { force: true });
    }
  }
});

test("closing the phone's picker, or a picker that does not open, adds nothing", async ({
  page,
}) => {
  const answers: object[] = [{ items: [] }, { error: "failed" }];
  await actAsPhoneApp(page, { "media.pickMedia": () => answers.shift() ?? {} });
  await openAlbum(page);
  const add = page.locator("[data-add-photos]");
  await add.click();
  await expect.poll(() => answers.length).toBe(1);
  await expect(page.getByText(copyText("video_add.reading"))).toBeHidden();
  await expect(page.locator(".justus-toast")).toHaveCount(0);
  await add.click();
  await expect(page.getByText(copyText("gallery.couldn_t_open_your_photos"))).toBeVisible();
  await expect(page.locator("[data-add-row]")).toHaveCount(0);
});
