/**
 * Ada picks Mac as her computer. Zoe asks by link while Ada's Justus is closed, Ada answers while
 * Zoe's is closed, and Zoe gets in and sees the whole photo with Ada's closed again: the two are never on together.
 */
import type { Page } from "@playwright/test";
import { noisePng } from "../add-photos.ts";
import { openPeopleOf } from "../album-pages.ts";
import { copyText } from "../copy.ts";
import { expect, test } from "../hub/fixtures.ts";
import type { HubInstance } from "../hub/registry-reader.ts";
import { openPersonSheet } from "../person-sheet.ts";
import {
  askToJoin,
  copyInviteLink,
  createAlbum,
  setName,
  skipIntro,
  startAllPhones,
  startPhone,
  stopPhone,
  words,
} from "./steps.ts";

const FILE = "computer-switch.png";
/** Wider than a small copy, so the width tells that the whole photo came. */
const SIDE = 1600;

test.afterEach(() => startAllPhones());

/** Whether the computer keeps what somebody asked through the link. */
async function keepsAnAsk(page: Page, options: { computer: HubInstance }) {
  const answer = await page.context().request.get(new URL("/__logs", options.computer.url).href);
  return /helper\.ask conn=.* isKept=true/.test(await answer.text());
}

/** Notes on the page whether the line ever showed: it can be gone again within a moment. */
async function watchAnswersLine(page: Page) {
  await page.evaluate(() => {
    const seen = document.body.dataset;
    new MutationObserver(() => {
      if (document.querySelector("[data-answers-on-the-way]")) seen.answersLine = "shown";
    }).observe(document.body, { childList: true, subtree: true });
  });
}

test("Zoe gets in through Ada's computer, though she and Ada are never on together", async ({
  instancePages,
  instances,
}) => {
  test.setTimeout(480_000);
  const [ada, mac, zoe] = instancePages;
  const [adaPhone, macComputer, zoePhone] = instances;
  const album = `Computer ${Date.now().toString(36)}`;
  await skipIntro([ada, mac, zoe]);
  await setName(ada, { name: "Ada" });
  await setName(mac, { name: "Mac" });
  await setName(zoe, { name: "Zoe" });
  await stopPhone(zoePhone);

  await createAlbum(ada, { name: album, file: FILE, colour: 71, picture: noisePng(SIDE, SIDE) });
  const link = await copyInviteLink(ada);
  await askToJoin(mac, { link, card: "join_keep.download_all" });
  const acceptAsCollaborator = ada.getByRole("button", {
    name: copyText("album.accept_as_collaborator"),
    exact: true,
  });
  // 60 s: the request travels over the hub to Ada's phone.
  await acceptAsCollaborator.click({ timeout: 60_000 });
  await expect(mac).toHaveURL(/\/albums\/[^/]+$/, { timeout: 60_000 });

  const sheet = await openPersonSheet(ada.getByRole("listitem").filter({ hasText: "Mac" }));
  await sheet.getByRole("switch", { name: words("computer.is_mine"), exact: true }).click();
  // 60 s: Ada's phone tells Mac of its albums and links, and hears that it has them.
  await expect(sheet).toContainText(words("computer.ready"), { timeout: 60_000 });
  await mac.getByRole("button", { name: copyText("album.more_options") }).click();
  const keep = mac.getByRole("menuitemcheckbox", { name: copyText("keep_all.title") });
  await expect(keep).toContainText(copyText("gallery.saved_count", { here: 1, total: 1 }), {
    timeout: 60_000,
  });
  await stopPhone(adaPhone);

  await startPhone(zoePhone);
  await askToJoin(zoe, { link });
  await expect
    .poll(() => keepsAnAsk(mac, { computer: macComputer }), {
      message: "Mac keeps what Zoe asks",
      timeout: 60_000,
    })
    .toBe(true);
  await stopPhone(zoePhone);

  await startPhone(adaPhone);
  await openPeopleOf(ada, { name: album });
  const wantsIn = ada.locator("li.ui-request-card", { hasText: "Zoe" });
  await expect(wantsIn).toBeVisible({ timeout: 60_000 });
  await watchAnswersLine(ada);
  await acceptAsCollaborator.click();
  await expect(ada.locator("body")).toHaveAttribute("data-answers-line", "shown");
  // 60 s: Mac has to have Ada's answer, the lists and the keys.
  await expect(ada.locator("[data-answers-on-the-way]")).toHaveCount(0, { timeout: 60_000 });
  await stopPhone(adaPhone);

  await startPhone(zoePhone);
  await zoe.goto("/albums");
  const card = zoe.locator("[data-album-card]", { hasText: album });
  const photo = zoe.getByRole("button", { name: new RegExp(FILE) });
  // The album opens by itself when the answer comes while the page is there; before that it is on the list.
  await expect(async () => {
    if (await card.isVisible()) await card.click({ timeout: 1_000 });
    await expect(photo).toBeVisible({ timeout: 1_000 });
  }).toPass({ timeout: 90_000 });
  await photo.click();
  // 60 s: the whole photo comes from Mac when Zoe opens it.
  await expect(zoe.locator("img[data-open-photo]")).toHaveJSProperty("naturalWidth", SIDE, {
    timeout: 60_000,
  });
});
