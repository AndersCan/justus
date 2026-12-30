/**
 * Two real bare instances: Ada saves a profile picture. Ben, in her album, sees it on her row under
 * People, and her initials again once she removes it. `pnpm test:e2e-p2p -g "profile picture"`
 */
import { copyText } from "../copy.js";
import { pngOf } from "../add-photos.js";
import { expect, test } from "../hub/fixtures.ts";
import { askToJoin, copyInviteLink, createAlbum, setName, skipIntro } from "./steps.ts";

/** The picture travels over the hub, like the join request. */
const ARRIVES = { timeout: 60_000 };

test("profile picture: Ben sees Ada's picture, and her initials once she removes it", async ({
  instancePages,
}) => {
  test.setTimeout(240_000);
  const [ada, ben] = instancePages;
  const stamp = Date.now().toString(36);
  const album = `Pictures ${stamp}`;
  await skipIntro([ada, ben]);
  await setName(ada, { name: "Ada" });
  await setName(ben, { name: "Ben" });

  await ada.goto("/settings");
  await ada
    .locator('input[type="file"][accept="image/*"]')
    .setInputFiles({ name: "ada.png", mimeType: "image/png", buffer: pngOf(200, 60, 120) });
  await ada.getByRole("slider", { name: copyText("avatar_crop.zoom_label") }).fill("1");
  await ada
    .getByRole("button", { name: copyText("avatar_crop.save"), exact: true })
    .last()
    .click();
  await expect(ada.locator("img.ui-avatar-lg")).toBeVisible();
  // The picture is kept by the phone, not by the page.
  await ada.reload();
  await expect(ada.locator("img.ui-avatar-lg")).toBeVisible();

  await createAlbum(ada, { name: album, file: "profile-picture-ada.png", colour: 41 });
  const link = await copyInviteLink(ada);
  await askToJoin(ben, { link });
  await expect(ada.getByText(copyText("album.wants_to_join", { folderName: album }))).toBeVisible(
    ARRIVES,
  );
  await ada.getByRole("button", { name: copyText("album.accept_as_viewer"), exact: true }).click();
  await expect(ben).toHaveURL(/\/albums\/[^/]+$/, ARRIVES);

  await ben
    .getByRole("link", { name: /People/ })
    .first()
    .click();
  const row = ben.locator("[data-member-key]", { hasText: "Ada" });
  const picture = row.locator("img.ui-avatar-photo");
  await expect(picture).toBeVisible(ARRIVES);
  // Loaded for real, not a broken image.
  await expect(picture).toHaveJSProperty("naturalWidth", 256);

  await ada.goto("/settings");
  await ada.getByRole("button", { name: copyText("lightbox.more_options"), exact: true }).click();
  await ada.getByRole("menuitem", { name: copyText("settings.remove"), exact: true }).click();
  await ada.getByRole("button", { name: copyText("settings_friends.remove"), exact: true }).click();
  await expect(ada.locator("img.ui-avatar-lg")).toHaveCount(0);
  await expect(picture).toHaveCount(0, ARRIVES);
  await expect(row.locator(".ui-avatar")).toHaveText("AD");
});
