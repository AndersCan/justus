/** Ada adds her own computer with the code it shows, once, and it saves the photos of an album she made before: `pnpm test:e2e-p2p -g "own computer"`. */
import { createAlbum, setName, skipIntro, words } from "./steps.ts";
import { expect, test } from "../hub/fixtures.ts";

test("Ada's own computer saves her albums", async ({ instancePages }) => {
  test.setTimeout(180_000);
  const [ada, mac] = instancePages;
  const run = Date.now().toString(36);
  const album = `Garden ${run}`;
  await skipIntro([ada, mac]);
  await setName(ada, { name: "Ada" });
  await mac.context().grantPermissions(["clipboard-read", "clipboard-write"]);
  await createAlbum(ada, { name: album, file: `garden-${run}.png`, colour: 41 });

  await mac.goto("/settings/computers");
  await mac.screenshot({ path: `${process.env.SHOTS}/mac-1.png` });
  await mac.getByRole("button", { name: words("own_computers.show_code"), exact: true }).click();
  await expect(mac.getByRole("img", { name: words("own_computers.qr_code") })).toBeVisible();
  await mac.getByRole("button", { name: words("invite.copy_link"), exact: true }).click();
  await mac.screenshot({ path: `${process.env.SHOTS}/mac-2.png` });
  const link = await mac.evaluate(() => navigator.clipboard.readText());

  // The join page hands the app the same fields in this form.
  await ada.goto(`/join?${link.slice(link.indexOf("#") + 1)}`);
  const asked = ada.locator("dialog[open]");
  await ada.screenshot({ path: `${process.env.SHOTS}/ada-1.png` });
  await asked.getByRole("button", { name: /^Add / }).click();
  await ada.screenshot({ path: `${process.env.SHOTS}/ada-2.png` });
  await expect(asked.locator("h3")).toHaveText(/is added$/, { timeout: 60_000 });
  await ada.screenshot({ path: `${process.env.SHOTS}/ada-3.png` });
  await asked.getByRole("button", { name: words("invite.close"), exact: true }).click();
  await expect(mac.locator("[data-computer-owner]")).toHaveText(
    words("own_computers.of_person", { name: "Ada" }),
    { timeout: 60_000 },
  );
  await mac.screenshot({ path: `${process.env.SHOTS}/mac-3.png` });
  await ada.goto("/settings/computers");
  await expect(ada.locator("[data-own-computer]")).toContainText("has everything", {
    timeout: 60_000,
  });
  await ada.screenshot({ path: `${process.env.SHOTS}/ada-4.png` });
  await ada.locator("[data-own-computer]").click();
  await ada.screenshot({ path: `${process.env.SHOTS}/ada-5.png` });
  await mac.goto("/albums");
  await mac.getByText(album).first().click();
  await mac.waitForTimeout(1500);
  await mac.screenshot({ path: `${process.env.SHOTS}/mac-4.png` });
  await mac.getByRole("button", { name: words("album.more_options") }).click();
  await mac.screenshot({ path: `${process.env.SHOTS}/mac-5.png` });
});
