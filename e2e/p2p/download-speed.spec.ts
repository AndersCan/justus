/**
 * Ben keeps everything in Ada's album and his row shows the live speed, then Done; Ada's page never shows a speed.
 */
import { openAlbum } from "../album-pages.ts";
import { askToJoin, copyInviteLink, createAlbum, resumeAll, setName, skipIntro } from "./steps.ts";
import { expect, test } from "../hub/fixtures.ts";
import { noisePng } from "../add-photos.ts";
import { copyText } from "../copy.ts";

const ALBUM = "Speed trip";
/** Noise photos of this side stay several MB each, so the run is over the 5 MB a speed needs. */
const SIDE = 1600;
const FILES = ["speed-1.png", "speed-2.png", "speed-3.png", "speed-4.png"];
const SPEED = /\d+(\.\d)? MB\/s on WiFi from Ada/;
const LATER_FILES = FILES.slice(1);

test.afterEach(() => resumeAll());

test("Ben's album row shows the live download speed from Ada, then Done, and Ada never sees one", async ({
  instancePages,
}) => {
  test.setTimeout(600_000);
  const [a, b] = instancePages;
  await skipIntro([a, b]);
  await setName(a, { name: "Ada" });
  await setName(b, { name: "Ben" });
  await createAlbum(a, { name: ALBUM, file: FILES[0], colour: 61, picture: noisePng(SIDE, SIDE) });
  const link = await copyInviteLink(a);
  await askToJoin(b, { link });
  await expect(a.getByText(copyText("album.wants_to_join", { folderName: ALBUM }))).toBeVisible({
    timeout: 60_000,
  });
  await a.getByRole("button", { name: copyText("album.accept_as_viewer"), exact: true }).click();
  await openAlbum(a);
  await expect(b).toHaveURL(/\/albums\/[^/]+$/, { timeout: 60_000 });
  await b.getByRole("button", { name: copyText("album.more_options") }).click();
  await b.getByRole("menuitemcheckbox", { name: copyText("keep_all.title") }).click();
  await b.keyboard.press("Escape");

  // Ada's page counts every mutation that shows a speed row; the count must stay 0.
  await a.evaluate(() => {
    document.body.dataset.adaSpeed = "0";
    new MutationObserver(() => {
      if (document.querySelector("[data-speed]")) {
        document.body.dataset.adaSpeed = String(Number(document.body.dataset.adaSpeed) + 1);
      }
    }).observe(document.body, {
      subtree: true,
      childList: true,
      attributes: true,
      characterData: true,
    });
  });

  const laterPictures = LATER_FILES.map((name) => ({
    name,
    mimeType: "image/png",
    buffer: noisePng(SIDE, SIDE),
  }));
  await a.setInputFiles("input[type=file]", laterPictures);

  const speed = b.locator("[data-speed]");
  const row = b.locator("[data-photo-wait]");
  await expect(speed, "Ben's live speed shows").toBeVisible({ timeout: 120_000 });
  await expect(speed).toHaveText(SPEED);
  await expect(speed).toHaveText(/Downloading/);
  const box = await speed.boundingBox();
  expect(box?.height ?? 99, "the speed row is one line").toBeLessThanOrEqual(24);

  await expect(row, "Ben's row goes to Done").toHaveText(/Done/, { timeout: 180_000 });
  await expect(row).toHaveText(/^\s*Done/);

  const adaSpeedSeen = await a.evaluate(() => document.body.dataset.adaSpeed ?? "0");
  expect(adaSpeedSeen, "Ada's page never shows a speed").toBe("0");
  await expect(a.locator("[data-speed]")).toHaveCount(0);
  const viewButtons = FILES.map((name) =>
    b.getByRole("button", { name: copyText("gallery.view", { name }) }),
  );
  await Promise.all(viewButtons.map((button) => expect(button).toBeVisible({ timeout: 30_000 })));
});
