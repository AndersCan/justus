/**
 * Two real bare instances: Ada lets Ben in with Sharing off. His phone offers no Share and no Save for her photo and
 * blocks screenshots there, while his own photo still goes out. Ada turns it on, and his open album offers both.
 * Run: pnpm test:e2e-p2p -g "sharing off"
 */
import type { Page } from "@playwright/test";
import { pngOf, runColour } from "../add-photos.js";
import { openPeople, startAlbum } from "../album-pages.ts";
import { expect, test } from "../hub/fixtures.ts";
import { openPersonSheet } from "../person-sheet.js";
import { actAsPhoneApp } from "../phone-app.js";
import { askToJoin, closePhoto, copyInviteLink, setName, skipIntro, words } from "./steps.ts";

const ADA_FILE = "sharing-off-ada.png";
const BEN_FILE = "sharing-off-ben.png";

interface OriginalOptions {
  album: string;
  file: string;
  colour: number;
}

/** Adds a photo to the open album of originals, with a yes to its question before the first one. */
async function addOriginal(page: Page, options: OriginalOptions) {
  const { album, file, colour } = options;
  const picked = { name: file, mimeType: "image/png", buffer: pngOf(...runColour(colour)) };
  const chooser = page.waitForEvent("filechooser");
  await page.locator("[data-add-photos]").click();
  await expect(page.getByText(words("originals.add_title", { album }))).toBeVisible();
  await page.getByRole("button", { name: words("originals.add_confirm"), exact: true }).click();
  await (await chooser).setFiles(picked);
  // 20 s: the photo is staged, stored and listed again.
  await expect(photoIn(page, { file })).toBeVisible({ timeout: 20_000 });
}

function photoIn(page: Page, options: Pick<OriginalOptions, "file">) {
  return page.getByRole("button", { name: new RegExp(options.file) });
}

function shareButton(page: Page) {
  const share = { name: words("share_photos.share"), exact: true };
  return page.locator("[data-lightbox]").getByRole("button", share);
}

function albumMenu(page: Page) {
  return page.getByRole("button", { name: words("album.more_options"), exact: true });
}

test("sharing off: Ben can't share Ada's photo or take a screenshot until she turns it on", async ({
  instancePages,
}) => {
  test.setTimeout(360_000);
  const [a, plain] = instancePages;
  const album = `Sharing off ${Date.now().toString(36)}`;
  const blocked: unknown[] = [];
  await skipIntro([a, plain]);
  await setName(a, { name: "Ada" });
  await setName(plain, { name: "Ben" });
  await startAlbum(a, { name: album });
  await addOriginal(a, { album, file: ADA_FILE, colour: 61 });

  const link = await copyInviteLink(a);
  await askToJoin(plain, { link });
  const card = a.locator(".ui-request-card", { hasText: album });
  const switchName = { name: words("sharing.can_share"), exact: true };
  const onCard = card.getByRole("switch", switchName);
  // 60 s: the join request travels over the hub to Ada's phone.
  await expect(onCard).toHaveAttribute("aria-checked", "true", { timeout: 60_000 });
  await onCard.click();
  await expect(onCard).toHaveAttribute("aria-checked", "false");
  const accept = { name: words("album.accept_as_collaborator"), exact: true };
  await card.getByRole("button", accept).click();

  // 60 s: the album syncs to Ben after Ada accepts.
  await expect(plain).toHaveURL(/\/albums\/[^/]+$/, { timeout: 60_000 });
  await expect(photoIn(plain, { file: ADA_FILE })).toBeVisible({ timeout: 60_000 });
  // A plain page adds Ben's own photo, as there is no phone picker here. From now on his page runs as in the app.
  await addOriginal(plain, { album, file: BEN_FILE, colour: 97 });
  const b = await plain.context().newPage();
  await skipIntro([b]);
  await actAsPhoneApp(b, {
    "share.block_screenshots": (args) => {
      blocked.push(args);
      return { ...Object(args) };
    },
  });
  const albumUrl = plain.url();
  await plain.close();
  await b.goto(albumUrl);
  await expect.poll(() => blocked.at(-1), { timeout: 20_000 }).toEqual({ isBlocked: true });

  await photoIn(b, { file: ADA_FILE }).click();
  const viewer = b.locator("[data-lightbox]");
  await expect(viewer).toBeVisible();
  await expect(shareButton(b), "Ada's photo with Sharing off").toHaveCount(0);
  await viewer.getByRole("button", { name: words("lightbox.more_options"), exact: true }).click();
  await expect(b.getByRole("menuitem", { name: words("lightbox.report") })).toBeVisible();
  await expect(b.getByRole("menuitem", { name: words("share_photos.save_to_photos") })).toHaveCount(
    0,
  );
  await b.keyboard.press("Escape");
  await closePhoto(b);
  await photoIn(b, { file: BEN_FILE }).click();
  await expect(shareButton(b), "the photo he added").toBeVisible();
  await closePhoto(b);

  const line = b.locator("[data-sharing-off-line]");
  await albumMenu(b).click();
  await expect(line).toHaveText(words("sharing.off_on_phone", { name: "Ada" }));
  await b.keyboard.press("Escape");
  await expect(line).toBeHidden();
  await photoIn(b, { file: ADA_FILE }).click();
  await expect(shareButton(b)).toHaveCount(0);

  await a.locator("[data-back-link]").click();
  await openPeople(a);
  const sheet = await openPersonSheet(a.getByRole("listitem").filter({ hasText: "Ben" }));
  const onSheet = sheet.getByRole("switch", switchName);
  await expect(onSheet).toHaveAttribute("aria-checked", "false");
  await onSheet.click();
  await expect(onSheet).toHaveAttribute("aria-checked", "true", { timeout: 20_000 });

  // 60 s: the change crosses the hub to Ben's phone, where Ada's photo is still open.
  await expect(shareButton(b), "Ada's photo with Sharing on").toBeVisible({ timeout: 60_000 });
  await expect.poll(() => blocked.at(-1)).toEqual({ isBlocked: false });

  await onSheet.click();
  // 60 s: and back again.
  await expect(shareButton(b), "Sharing off again").toHaveCount(0, { timeout: 60_000 });
  await expect.poll(() => blocked.at(-1)).toEqual({ isBlocked: true });
  await closePhoto(b);
  await b.goto("/albums");
  await expect.poll(() => blocked.at(-1), { timeout: 20_000 }).toEqual({ isBlocked: false });
});
