/** Ada adds her own computer with the code it shows, finds a deleted photo on it, removes it, starts it over and adds it again: `pnpm test:e2e-p2p -g "own computer"`. */
import type { Page } from "@playwright/test";
import type { HubInstance } from "../hub/registry-reader.ts";
import { expect, test } from "../hub/fixtures.ts";
import {
  createAlbum,
  setName,
  skipIntro,
  startAllPhones,
  startPhone,
  stopPhone,
  words,
} from "./steps.ts";

const COMPUTERS = "/settings/computers";

function button(page: Page, options: { id: string }) {
  return page.getByRole("button", { name: words(options.id), exact: true });
}

/** The link under the code the computer shows. */
async function computerLink(mac: Page): Promise<string> {
  await mac.goto(COMPUTERS);
  await button(mac, { id: "own_computers.show_code" }).click();
  await expect(mac.getByRole("img", { name: words("own_computers.qr_code") })).toBeVisible();
  await button(mac, { id: "invite.copy_link" }).click();
  return mac.evaluate(() => navigator.clipboard.readText());
}

interface AddComputerOptions {
  mac: Page;
}

async function addComputer(ada: Page, options: AddComputerOptions): Promise<void> {
  const { mac } = options;
  const link = await computerLink(mac);
  // The join page hands the app the same fields in this form.
  await ada.goto(`/join?${link.slice(link.indexOf("#") + 1)}`);
  const sheet = ada.locator("dialog[open]");
  await sheet.getByRole("button", { name: /^Add / }).click();
  await expect(sheet.locator("h3")).toHaveText(/^Added /, { timeout: 60_000 });
  await sheet.getByRole("button", { name: words("invite.close"), exact: true }).click();
  await expect(mac.locator("[data-computer-owner]")).toHaveText(
    words("own_computers.of_person", { name: "Ada" }),
    { timeout: 60_000 },
  );
  await expect(ada.locator("[data-own-computer]")).toContainText(
    words("own_computers.has_everything_here"),
    { timeout: 60_000 },
  );
}

interface DeletePhotoOptions {
  file: string;
}

/** Deletes a photo from the album that shows. */
async function deletePhoto(ada: Page, options: DeletePhotoOptions): Promise<void> {
  const { file } = options;
  await ada.getByRole("button", { name: words("gallery.view", { name: file }) }).click();
  await button(ada, { id: "lightbox.delete_2" }).click();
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
  await button(mac, { id: "own_computers.start_over" }).click();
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
  await deletePhoto(ada, { file: `garden-${run}.png` });
  await mac.goto(COMPUTERS);
  const deleted = mac.locator("[data-deleted-photo]").filter({ hasText: album });
  await expect(deleted).toContainText(words("deleted_photos.days_left", { days: 30 }), {
    timeout: 60_000,
  });
  await deleted.getByRole("button", { name: words("deleted_photos.save"), exact: true }).click();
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
    words("own_computers.removed_by", { name: "Ada" }),
    { timeout: 30_000 },
  );

  await startOver(mac, { computer });
  await mac.goto("/albums");
  await expect(mac.getByText(words("albums.join_with_an_invite_link")).first()).toBeVisible();
  await expect(mac.getByText(album)).toHaveCount(0);
  await addComputer(ada, { mac });
  await startOver(mac, { computer });
});
