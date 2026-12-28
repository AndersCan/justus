import { expect, test } from "@playwright/test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { pngOf, runColour } from "./add-photos.js";
import { writeSharedBatch } from "./share-in-helper.js";
import { copyText } from "./copy.js";
import { openInviteSheet } from "./invite-sheet.ts";

const EMPTY_CACHE = resolve(".dev-e2e/empty/cache");

// A fresh install: no welcome-seen flag, so "/" lands on the intro. A phone that already has an
// album skips the intro, so this file runs on the worklet with no sample album (playwright.config.ts,
// "first-run" project; scripts/e2e-server.ts). The test that creates an album stays last.
test.use({ storageState: { cookies: [], origins: [] } });
// The terms screen comes before the intro; these tests are about the intro, so the phone has agreed.
test.beforeEach(({ page }) =>
  page.addInitScript(() => localStorage.setItem("justus:terms-accepted", "1")),
);

/**
 * First run: the intro cards, the profile step, then the create-or-join
 * choice. Saving the name re-renders the avatar preview; it once threw inside
 * the save transition, killing the onboarding actor and leaving the saving label up
 * for good.
 */
test("the intro saves the name and moves on to the choice", async ({ page }) => {
  await page.goto("/");
  await expect(page).toHaveURL(/\/welcome$/);

  await expect(
    page.getByRole("heading", { name: copyText("intro_cards.no_server_in_the_middle") }),
  ).toBeVisible();
  await page.getByRole("button", { name: copyText("welcome.skip") }).click();
  const name = page.getByLabel(copyText("settings.your_name"));
  const preview = page.locator("[data-avatar] span");
  await name.fill("");
  await name.pressSequentially("Robin Park");
  await expect(preview).toHaveText("RP");

  await page.getByRole("button", { name: copyText("welcome.continue") }).click();
  await expect(page.getByRole("heading", { name: copyText("welcome.start_sharing") })).toBeVisible({
    timeout: 20_000,
  });
  expect(await page.evaluate(() => localStorage.getItem("justus:welcome-seen"))).toBe("1");
});

test("three cards, no Skip on the last, Back returns to the card left", async ({ page }) => {
  await page.goto("/");
  await expect(
    page.getByRole("heading", { name: copyText("intro_cards.no_server_in_the_middle") }),
  ).toBeVisible();
  await expect(page.getByRole("button", { name: copyText("welcome.skip") })).toBeVisible();
  await page.getByRole("button", { name: copyText("welcome.next") }).click();
  await expect(
    page.getByRole("heading", { name: copyText("intro_cards.no_accounts") }),
  ).toBeVisible();
  // The phone's real six words, read from the worklet.
  await expect(page.locator("[data-own-words]")).toHaveText(/([a-z]+ ){5}[a-z]+\s*$/);
  await page.getByRole("button", { name: copyText("welcome.next") }).click();
  await expect(
    page.getByRole("heading", { name: copyText("intro_cards.you_decide_who_joins") }),
  ).toBeVisible();
  await expect(page.getByRole("button", { name: copyText("welcome.skip") })).toHaveCount(0);

  await page.getByRole("button", { name: copyText("welcome.continue") }).click();
  await expect(page.getByLabel(copyText("settings.your_name"))).toBeVisible();
  await page.getByRole("button", { name: copyText("welcome.back") }).click();
  await expect(
    page.getByRole("heading", { name: copyText("intro_cards.you_decide_who_joins") }),
  ).toBeVisible();

  await page.getByRole("button", { name: copyText("welcome.back") }).click();
  await page.getByRole("button", { name: copyText("welcome.back") }).click();
  await expect(
    page.getByRole("heading", { name: copyText("intro_cards.no_server_in_the_middle") }),
  ).toBeVisible();
  await page.getByRole("button", { name: copyText("welcome.skip") }).click();
  await page.getByRole("button", { name: copyText("welcome.back") }).click();
  await expect(
    page.getByRole("heading", { name: copyText("intro_cards.no_server_in_the_middle") }),
  ).toBeVisible();
});

test("the tabs stay hidden until the name is saved", async ({ page }) => {
  const tabs = page.getByRole("navigation", { name: copyText("app.main") });
  await page.goto("/");
  await expect(
    page.getByRole("heading", { name: copyText("intro_cards.no_server_in_the_middle") }),
  ).toBeVisible();
  await expect(tabs).toHaveCount(0);
  await page.getByRole("button", { name: copyText("welcome.skip") }).click();
  await expect(page.getByLabel(copyText("settings.your_name"))).toBeVisible();
  await expect(tabs).toHaveCount(0);
  await page.getByLabel(copyText("settings.your_name")).fill("Robin Park");
  await page.getByRole("button", { name: copyText("welcome.continue") }).click();
  await expect(page.getByRole("heading", { name: copyText("welcome.start_sharing") })).toBeVisible({
    timeout: 20_000,
  });
  await expect(tabs.getByRole("link", { name: copyText("app.photos") })).toBeVisible();
});

test("a friend link opened before the welcome shows once the name is saved", async ({ page }) => {
  const params = new URLSearchParams({ f: "a".repeat(64), o: "b".repeat(64), a: "Tom" });
  await page.goto(`/join?${params}`);
  await expect(page).toHaveURL(/\/welcome$/);
  const sheet = page.getByRole("dialog", {
    name: copyText("friend_link.wants_to_be_friends", { name: "Tom" }),
  });
  await page.getByRole("button", { name: copyText("welcome.skip") }).click();
  await page.getByLabel(copyText("settings.your_name")).fill("Robin Park");
  await expect(sheet).toHaveCount(0);
  await page.getByRole("button", { name: copyText("welcome.continue") }).click();
  await expect(sheet).toBeVisible({ timeout: 20_000 });
  await sheet.getByRole("button", { name: copyText("album.decline") }).click();
  await expect(sheet).toHaveCount(0);
});

test("an invite link opened before the welcome asks once the name is saved", async ({ page }) => {
  const code = "a".repeat(64);
  const owner = "b".repeat(64);
  await page.goto(`/join?i=${code}&o=${owner}&n=Garden&a=Tom`);
  await expect(page).toHaveURL(/\/welcome$/);
  // The invite leaves one card: Skip is gone and Continue goes straight to the name step.
  await expect(page.getByRole("button", { name: copyText("welcome.skip") })).toHaveCount(0);
  await page.getByRole("button", { name: copyText("welcome.continue") }).click();
  await expect(
    page.getByRole("heading", { name: copyText("intro_cards.you_decide_who_joins") }),
  ).toHaveCount(0);
  await page.getByLabel(copyText("settings.your_name")).fill("Joe");
  await page.getByRole("button", { name: copyText("welcome.continue") }).click();
  const question = page.getByRole("dialog", {
    name: copyText("invite.ask_to_join", { album: "Garden" }),
  });
  await expect(question).toBeVisible({ timeout: 20_000 });
  // The inviter's name typed into the link is never shown; the album name is.
  await expect(page.getByText(/Tom/)).toHaveCount(0);

  // Not now leaves a way back to the invite, above Create album.
  await question.getByRole("button", { name: copyText("invite.not_now") }).click();
  await expect(question).toHaveCount(0);
  const again = page.locator("[data-opened-invite]").getByRole("button");
  await expect(again).toBeVisible();
  const againBox = await again.boundingBox();
  const createBox = await page.locator("[data-create-album]").boundingBox();
  expect(againBox?.y ?? Infinity).toBeLessThan(createBox?.y ?? 0);
  await again.click();
  await expect(question).toBeVisible({ timeout: 20_000 });
});

/** Photos shared before the welcome is done wait: no sheet covers the intro or the name. */
test("shared photos wait while the welcome is on screen", async ({ page }) => {
  const dir = mkdtempSync(join(tmpdir(), "share-in-"));
  const path = join(dir, "w.png");
  writeFileSync(path, pngOf(...runColour(31)));
  const { id } = writeSharedBatch(EMPTY_CACHE, [
    { path, name: "w.png" },
    { path, name: "x.png" },
  ]);
  try {
    await page.goto("/");
    await expect(page).toHaveURL(/\/welcome$/);
    await page.evaluate(() => dispatchEvent(new CustomEvent("justus:shared")));
    await page.getByRole("button", { name: copyText("welcome.skip") }).click();
    await page.getByLabel(copyText("settings.your_name")).fill("Robin Park");
    await page.getByRole("button", { name: copyText("welcome.continue") }).click();
    await expect(
      page.getByRole("heading", { name: copyText("welcome.start_sharing") }),
    ).toBeVisible({
      timeout: 20_000,
    });
    await expect(
      page.getByRole("dialog", { name: copyText("share_to_album.add_photos_to", { count: 2 }) }),
    ).toHaveCount(0);
  } finally {
    rmSync(dir, { recursive: true, force: true });
    rmSync(resolve(EMPTY_CACHE, "shared-in", id), { recursive: true, force: true });
  }
});

/** Creating the first album lands inside it, where its add button names it,
 * not on copyText("gallery.all"), where it would be unclear which album photos go to. Its empty
 * state also shows above the tabs on a 320x640 phone, with no scrolling. */
test("creating the first album opens it", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: copyText("welcome.skip") }).click();
  await page.getByLabel(copyText("settings.your_name")).fill("Robin Park");
  await page.getByRole("button", { name: copyText("welcome.continue") }).click();
  await expect(page.getByRole("heading", { name: copyText("welcome.start_sharing") })).toBeVisible({
    timeout: 20_000,
  });

  await page.getByLabel(copyText("start_album.album_name")).fill("Summer");
  await page.getByRole("button", { name: copyText("start_album.create_album") }).click();
  await expect(page).toHaveURL(/\/albums\/[^/]+$/, { timeout: 20_000 });
  await expect(
    page.getByRole("button", {
      name: copyText("gallery.add_photos_or_videos"),
    }),
  ).toBeVisible();

  // The layout depends on the width only: the smallest phone the Play emulator runs.
  await page.setViewportSize({ width: 320, height: 640 });
  const empty = page.getByText(copyText("gallery.no_photos_in_this_album"), { exact: true });
  const tabs = page.getByRole("navigation", { name: copyText("app.main") });
  await expect(empty).toBeVisible();
  const box = await empty.boundingBox();
  const nav = await tabs.boundingBox();
  const bottom = (box?.y ?? Number.POSITIVE_INFINITY) + (box?.height ?? 0);
  expect(bottom).toBeLessThanOrEqual(Math.min(640, nav?.y ?? 0));

  // The solo Admin invites from People, a link above the tabs. The album page has no Copy button.
  const people = page.getByRole("link", { name: copyText("gallery.invite_members"), exact: true });
  await expect(people).toBeVisible();
  const peopleBox = await people.boundingBox();
  const peopleBottom = (peopleBox?.y ?? Number.POSITIVE_INFINITY) + (peopleBox?.height ?? 0);
  expect(peopleBottom).toBeLessThanOrEqual(Math.min(640, nav?.y ?? 0));
  await expect(
    page.getByRole("button", { name: copyText("invite.copy_invite_link"), exact: true }),
  ).toHaveCount(0);

  await people.click();
  await openInviteSheet(page);
  await expect(
    page.getByRole("button", { name: copyText("invite.copy_invite_link"), exact: true }),
  ).toBeVisible();
});
