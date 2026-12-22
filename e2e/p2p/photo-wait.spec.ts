/**
 * Two real bare instances: Ben's phone is paused, Ada adds 3 photos and her album page says
 * they wait for Ben's phone; when Ben's phone is back it fetches the previews by itself
 * (Ben stays on Settings) and Ada's line goes.
 *
 *   pnpm test:e2e-p2p e2e/p2p/photo-wait.spec.ts
 */
import {
  askToJoin,
  copyInviteLink,
  createAlbum,
  pausePhone,
  resumeAll,
  setName,
  skipIntro,
  words,
} from "./steps.ts";
import { expect, test } from "../hub/fixtures.ts";
import { pngOf, runColour } from "../add-photos.js";
import { copyText } from "../copy.js";

const ALBUM = "Wait trip";

test.afterEach(() => resumeAll());

test("Ada's waiting line appears while Ben's phone is paused and goes without a tap from Ben", async ({
  instancePages,
  instances,
}) => {
  test.setTimeout(300_000);
  const [a, b] = instancePages;
  await skipIntro([a, b]);
  await setName(a, { name: "Ada" });
  await setName(b, { name: "Ben" });
  await createAlbum(a, { name: ALBUM, file: "wait-first.png", colour: 51 });
  const link = await copyInviteLink(a);
  await askToJoin(b, { link });
  await expect(a.getByText(copyText("album.wants_to_join", { folderName: ALBUM }))).toBeVisible({
    timeout: 60_000,
  });
  await a.getByRole("button", { name: copyText("album.accept_as_viewer"), exact: true }).click();
  await a.getByRole("link", { name: copyText("album.see_photos_in_this_album") }).click();
  await expect(b).toHaveURL(/\/albums\/[^/]+$/, { timeout: 60_000 });
  await expect(
    b.getByRole("button", { name: copyText("gallery.view", { name: "wait-first.png" }) }),
  ).toBeVisible({
    timeout: 60_000,
  });
  await b.goto("/settings");

  // Ada has read Ben's record (he has the first preview) before his phone goes away, so a new photo reads as missing from it.
  await a
    .getByRole("button", { name: copyText("gallery.view", { name: "wait-first.png" }) })
    .click();
  await a.getByRole("button", { name: /show who has this photo$/ }).click();
  await expect(a.locator('[data-copy-id="full_photo.only_preview"]')).toBeVisible({
    timeout: 60_000,
  });
  await a.keyboard.press("Escape");
  await a.keyboard.press("Escape");
  await expect(a.getByRole("button", { name: /show who has this photo$/ })).toHaveCount(0);

  const resume = await pausePhone(instances[1]);
  await a.setInputFiles(
    "input[type=file]",
    [52, 53, 54].map((colour) => ({
      name: `wait-${colour}.png`,
      mimeType: "image/png",
      buffer: pngOf(...runColour(colour)),
    })),
  );
  // 30 s: three adds and their listing on a loaded runner.
  await expect(
    a.locator('[data-copy-id="gallery.photos_wait_for_one"]'),
    "Ada's line while Ben is paused",
  ).toHaveText(
    words("gallery.photos_wait_for_one", {
      items: words("count.photos", { photos: 3 }),
      name: "Ben",
    }),
    {
      timeout: 30_000,
    },
  );

  // 90 s: Ada's phone needs about 14 s to see Ben is gone and the strip reads him as connected for 30 s more,
  // so the connecting-to-Ben line (first 15 s) never shows; resuming sooner never cuts the link.
  await expect(
    a.getByText(words("gallery.nobody_connected_right_now"), { exact: true }),
    "Ada sees Ben's link drop",
  ).toBeVisible({ timeout: 90_000 });

  resume();
  // 60 s: reconnecting after a resume took 2-16 s, then three previews.
  await expect(
    a.locator('[data-copy-id^="gallery.photos_wait"]'),
    "Ada's line after Ben is back",
  ).toHaveCount(0, { timeout: 60_000 });
  await expect(b).toHaveURL(/\/settings$/);
});
