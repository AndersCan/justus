/** Ada adds her own computer with the code it shows, finds a deleted photo on it, removes it, starts it over and adds it again: `pnpm test:e2e-p2p -g "own computer"`. */
import type { Page } from "@playwright/test";
import type { HubInstance } from "../hub/registry-reader.ts";
import { expect, test } from "../hub/fixtures.ts";
import { pickViewerItem } from "../album-pages.ts";
import { addComputer, button, COMPUTERS, THIS_COMPUTER } from "./computer-steps.ts";
import {
  createAlbum,
  setName,
  skipIntro,
  startAllPhones,
  startPhone,
  stopPhone,
  words,
} from "./steps.ts";

interface DeletePhotoOptions {
  file: string;
}

/** Deletes a photo from the album that shows. */
async function deletePhoto(ada: Page, options: DeletePhotoOptions): Promise<void> {
  const { file } = options;
  await ada.getByRole("button", { name: words("gallery.view", { name: file }) }).click();
  await pickViewerItem(ada, { id: "lightbox.delete_2" });
  await ada
    .locator("wa-dialog[open]")
    .getByRole("button", { name: words("lightbox.delete_2") })
    .click();
  await expect(
    ada.getByRole("button", { name: words("gallery.view", { name: file }) }),
  ).toHaveCount(0);
}

interface StartOverOptions {
  computer: HubInstance;
}

/** Leaves the computer nobody's, as the tests after this one need it. */
async function startOver(mac: Page, options: StartOverOptions): Promise<void> {
  const { computer } = options;
  await mac.goto(COMPUTERS);
  const startOverName = words("own_computers.start_over", THIS_COMPUTER);
  await mac.getByRole("button", { name: startOverName, exact: true }).click();
  await button(mac, { id: "own_computers.delete_everything" }).click();
  await expect(mac.locator("[data-reopen]")).toBeVisible();
  await stopPhone(computer);
  await startPhone(computer);
}

test.afterAll(startAllPhones);

test("Ada's own computer saves her albums, and can be added again after it started over", async ({
  instancePages,
  instances,
}) => {
  test.setTimeout(240_000);
  const [ada] = instancePages;
  // The hub runs the last one as a computer, the others as phones.
  const mac = instancePages.at(-1);
  const computer = instances.at(-1);
  if (mac === undefined || computer === undefined) throw new Error("no computer");
  const run = Date.now().toString(36);
  const album = `Garden ${run}`;
  await skipIntro([ada, mac]);
  await setName(ada, { name: "Ada" });
  await mac.context().grantPermissions(["clipboard-read", "clipboard-write"]);
  await createAlbum(ada, { name: album, file: `garden-${run}.png`, colour: 41 });

  await addComputer(ada, { mac });
  await mac.goto("/albums");
  await expect(mac.getByText(album).first()).toBeVisible({ timeout: 30_000 });

  await ada.goto("/albums");
  await ada.getByText(album).first().click();
  const line = ada.locator("[data-album-computer]");
  await expect(line.locator('[data-copy-id="own_computers.has_album"]')).toBeVisible({
    timeout: 60_000,
  });
  const name = (await line.getAttribute("data-album-computer")) ?? "";

  await mac.goto(COMPUTERS);
  const saved = mac.getByRole("switch", { name: album });
  await expect(saved).toBeChecked();
  await saved.click();
  await expect(saved).not.toBeChecked();
  await expect(line.getByText(words("own_computers.is_off_on", { name }))).toBeVisible({
    timeout: 30_000,
  });
  await saved.click();
  await expect(saved).toBeChecked();
  await expect(line.getByText(words("own_computers.has_album", { name }))).toBeVisible({
    timeout: 60_000,
  });

  await ada
    .getByRole("button", { name: words("gallery.view", { name: `garden-${run}.png` }) })
    .click();
  await pickViewerItem(ada, { id: "lightbox.details" });
  await expect(ada.locator(".justus-holders-text")).toContainText(name);
  await ada.goto("/albums");
  await ada.getByText(album).first().click();
  await deletePhoto(ada, { file: `garden-${run}.png` });
  await mac.goto(COMPUTERS);
  const deleted = mac.locator("[data-deleted-photo]").filter({ hasText: album });
  await expect(deleted).toContainText(words("deleted_photos.days_left", { days: 30 }), {
    timeout: 60_000,
  });
  // The file is named by its date, never by what the phone called it.
  const save = words("deleted_photos.save_photo_label", { name: "justus-DATE", album });
  const [start = "", end = ""] = save.split("DATE");
  await deleted
    .getByRole("button", { name: new RegExp(`^${start}[-0-9a-z]+\\.jpg${end}$`) })
    .click();
  await expect(mac.getByText(words("deleted_photos.saved"))).toBeVisible();

  await ada.goto(COMPUTERS);
  await ada.locator("[data-own-computer]").click();
  await ada.locator("[data-remove-computer]").click();
  await ada
    .getByRole("button", { name: /^Remove / })
    .last()
    .click();
  await expect(ada.locator("[data-own-computer]")).toHaveCount(0);
  await mac.goto(COMPUTERS);
  await expect(mac.locator("[data-computer-owner]")).toHaveText(
    words("own_computers.removed_by", { name: "Ada", ...THIS_COMPUTER }),
    { timeout: 30_000 },
  );

  await startOver(mac, { computer });
  await mac.goto("/albums");
  await expect(mac.getByText(words("albums.join_with_an_invite_link")).first()).toBeVisible();
  await expect(mac.getByText(album)).toHaveCount(0);
  await addComputer(ada, { mac });
  await startOver(mac, { computer });
});
