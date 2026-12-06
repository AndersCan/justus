import { expect, test } from "@playwright/test";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { pngOf, runColour } from "./add-photos.js";
import { writeSharedBatch } from "./share-in-helper.js";

const EMPTY_CACHE = resolve(".dev-e2e/empty/cache");

/** The text of a catalogue entry, read by id so a reword in en.json does not break the test. */
function copyText(id: string): string {
  return JSON.parse(readFileSync(resolve("apps/web/src/copy/en.json"), "utf8"))[id].text;
}
const INTRO_HEADING = copyText("intro_cards.no_server_in_the_middle");
const DECIDE_HEADING = copyText("intro_cards.you_decide_who_joins");
const SKIP = copyText("welcome.skip");
const NEXT = copyText("welcome.next");
const CONTINUE = copyText("welcome.continue");
const BACK = copyText("welcome.back");
const YOUR_NAME = copyText("welcome.your_name");
const START_SHARING = copyText("welcome.start_sharing");
const CREATE_AN_ALBUM = copyText("welcome.create_an_album");
const ALBUM_NAME = copyText("start_album.album_name");
const ASK_TO_JOIN = copyText("invite.ask_to_join_unnamed");

// A fresh install: no welcome-seen flag, so "/" lands on the intro. A phone that already has an
// album skips the intro, so this file runs on the worklet with no sample album (playwright.config.ts,
// "first-run" project; scripts/e2e-server.mjs). The test that creates an album stays last.
test.use({ storageState: { cookies: [], origins: [] } });

/**
 * First run: the intro cards, the profile step, then the create-or-join
 * choice. Saving the name re-renders the avatar preview; it once threw inside
 * the save transition, killing the onboarding actor and leaving "Saving…" up
 * for good.
 */
test("the intro saves the name and moves on to the choice", async ({ page }) => {
  await page.goto("/");
  await expect(page).toHaveURL(/\/welcome$/);

  await expect(page.getByRole("heading", { name: INTRO_HEADING })).toBeVisible();
  await page.getByRole("button", { name: SKIP }).click();
  const name = page.getByLabel(YOUR_NAME);
  const preview = page.locator("[data-avatar] span");
  await name.fill("");
  await name.pressSequentially("Robin Park");
  await expect(preview).toHaveText("RP");

  await page.getByRole("button", { name: CONTINUE }).click();
  await expect(page.getByRole("heading", { name: START_SHARING })).toBeVisible({
    timeout: 20_000,
  });
  expect(await page.evaluate(() => localStorage.getItem("justus:welcome-seen"))).toBe("1");
});

test("two cards, no Skip on the last, Back returns to the card left", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByRole("heading", { name: INTRO_HEADING })).toBeVisible();
  await expect(page.getByRole("button", { name: SKIP })).toBeVisible();
  await page.getByRole("button", { name: NEXT }).click();
  await expect(page.getByRole("heading", { name: DECIDE_HEADING })).toBeVisible();
  await expect(page.getByRole("button", { name: SKIP })).toHaveCount(0);

  await page.getByRole("button", { name: CONTINUE }).click();
  await expect(page.getByLabel(YOUR_NAME)).toBeVisible();
  await page.getByRole("button", { name: BACK }).click();
  await expect(page.getByRole("heading", { name: DECIDE_HEADING })).toBeVisible();

  await page.getByRole("button", { name: BACK }).click();
  await expect(page.getByRole("heading", { name: INTRO_HEADING })).toBeVisible();
  await page.getByRole("button", { name: SKIP }).click();
  await page.getByRole("button", { name: BACK }).click();
  await expect(page.getByRole("heading", { name: INTRO_HEADING })).toBeVisible();
});

test("the tabs stay hidden until the name is saved", async ({ page }) => {
  const tabs = page.getByRole("navigation", { name: "Main" });
  await page.goto("/");
  await expect(page.getByRole("heading", { name: INTRO_HEADING })).toBeVisible();
  await expect(tabs).toHaveCount(0);
  await page.getByRole("button", { name: SKIP }).click();
  await expect(page.getByLabel(YOUR_NAME)).toBeVisible();
  await expect(tabs).toHaveCount(0);
  await page.getByLabel(YOUR_NAME).fill("Robin Park");
  await page.getByRole("button", { name: CONTINUE }).click();
  await expect(page.getByRole("heading", { name: START_SHARING })).toBeVisible({
    timeout: 20_000,
  });
  await expect(tabs.getByRole("link", { name: "Photos" })).toBeVisible();
});

test("an invite link opened before the welcome asks once the name is saved", async ({ page }) => {
  const code = "a".repeat(64);
  const owner = "b".repeat(64);
  await page.goto(`/join?i=${code}&o=${owner}&n=Garden&a=Tom`);
  await expect(page).toHaveURL(/\/welcome$/);
  await page.getByRole("button", { name: SKIP }).click();
  await page.getByLabel(YOUR_NAME).fill("Joe");
  await page.getByRole("button", { name: CONTINUE }).click();
  const question = page.getByRole("dialog", { name: ASK_TO_JOIN });
  await expect(question).toBeVisible({ timeout: 20_000 });
  // The names typed into the link are never shown.
  await expect(page.getByText(/Garden|Tom/)).toHaveCount(0);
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
    await page.getByRole("button", { name: SKIP }).click();
    await page.getByLabel(YOUR_NAME).fill("Robin Park");
    await page.getByRole("button", { name: CONTINUE }).click();
    await expect(page.getByRole("heading", { name: START_SHARING })).toBeVisible({
      timeout: 20_000,
    });
    await expect(page.getByRole("dialog", { name: "Add 2 photos to" })).toHaveCount(0);
  } finally {
    rmSync(dir, { recursive: true, force: true });
    rmSync(resolve(EMPTY_CACHE, "shared-in", id), { recursive: true, force: true });
  }
});

/** Creating the first album lands inside it, where its add button names it,
 * not on "All", where it would be unclear which album photos go to. Its empty
 * state also shows above the tabs on a 320x640 phone, with no scrolling. */
test("creating the first album opens it", async ({ page }) => {
  const copy = JSON.parse(readFileSync(resolve("apps/web/src/copy/en.json"), "utf8"));
  await page.goto("/");
  await page.getByRole("button", { name: SKIP }).click();
  await page.getByLabel(YOUR_NAME).fill("Robin Park");
  await page.getByRole("button", { name: CONTINUE }).click();
  await expect(page.getByRole("heading", { name: START_SHARING })).toBeVisible({
    timeout: 20_000,
  });

  await page.getByLabel(ALBUM_NAME).fill("Summer");
  await page.getByRole("button", { name: CREATE_AN_ALBUM }).click();
  await expect(page).toHaveURL(/\/albums\/[^/]+$/, { timeout: 20_000 });
  await expect(page.getByRole("button", { name: "Add photos to Summer" })).toBeVisible();

  // The layout depends on the width only: the smallest phone the Play emulator runs.
  await page.setViewportSize({ width: 320, height: 640 });
  const empty = page.getByText(copy["gallery.no_photos_in_this_album"].text, { exact: true });
  const tabs = page.getByRole("navigation", { name: copy["app.main"].text });
  await expect(empty).toBeVisible();
  const box = await empty.boundingBox();
  const nav = await tabs.boundingBox();
  const bottom = (box?.y ?? Number.POSITIVE_INFINITY) + (box?.height ?? 0);
  expect(bottom).toBeLessThanOrEqual(Math.min(640, nav?.y ?? 0));
});
