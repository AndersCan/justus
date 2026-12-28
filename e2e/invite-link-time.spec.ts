import { openPeople, startAlbum } from "./album-pages.ts";
import { expect, test, type Page } from "@playwright/test";
import { copyText } from "./copy.js";
import { openInviteSheet } from "./invite-sheet.ts";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

const STATE = resolve(".dev-e2e/storage/justus.json");
const DAY = 24 * 60 * 60_000;

/** Holds the first save of a link's end time for `holdMs`; later saves pass at once. */
async function holdFirstLinkSave(page: Page, { holdMs }: { holdMs: number }) {
  let held = false;
  await page.routeWebSocket(/.*/, (ws) => {
    const server = ws.connectToServer();
    ws.onMessage((m) => {
      const text = typeof m === "string" ? m : Buffer.from(m).toString("latin1");
      if (!held && text.includes("photos.saveInviteLink")) {
        held = true;
        setTimeout(() => server.send(m), holdMs);
      } else server.send(m);
    });
    server.onMessage((m) => ws.send(m));
  });
}

/** The end times this phone saved for its albums' links. */
function savedEnds(): number[] {
  const state = JSON.parse(readFileSync(STATE, "utf8")) as {
    folders: { invite?: { links?: { to: number }[] } }[];
  };
  return state.folders.flatMap((f) => (f.invite?.links ?? []).map((l) => l.to));
}

/** The end time (ms) of the link on the clipboard, once it is there. */
async function copiedEnd(page: Page): Promise<number> {
  await expect
    .poll(() => page.evaluate(() => navigator.clipboard.readText()), { timeout: 10_000 })
    .toMatch(/[#&]e=\d+/);
  const link = await page.evaluate(() => navigator.clipboard.readText());
  return Number(/[#&]e=(\d+)/.exec(link)?.[1]) * 1000;
}

interface OwnAlbum {
  name: string;
}

/** Every test has its own album, so no link from another test is live in it. */
async function openSheetAfterReload(page: Page, options: OwnAlbum) {
  await startAlbum(page, options);
  await openPeople(page);
  await expect(
    page.getByRole("heading", { name: copyText("album.members"), exact: true }),
  ).toBeVisible({
    timeout: 20_000,
  });
  await page.reload();
  await openInviteSheet(page);
}

const copyLinkButton = (page: Page) =>
  page
    .locator(
      'button:has([data-copy-id="invite.copy_invite_link"]), button:has([data-copy-id="invite.copy_link"])',
    )
    .first();

test("a time picked before the first link is the time of the copied link, while its end time saves", async ({
  page,
  context,
}) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await holdFirstLinkSave(page, { holdMs: 3000 });
  await openSheetAfterReload(page, { name: "Time first" });
  // No link yet: the time part opens from the button and its radios default to 1 day.
  await page.getByRole("button", { name: copyText("invite.change_what"), exact: true }).click();
  const time = page.locator('[data-invite-part="time"]');
  await expect(time).toBeVisible();
  await expect(time.locator('input[name="link-valid-for"][value="1d"]')).toBeChecked();
  await time.locator('input[name="link-valid-for"][value="7d"]').check();
  await time.getByRole("button", { name: copyText("invite.close"), exact: true }).click();
  await expect(page.locator('[data-invite-part="link"]')).toBeVisible();
  await page.evaluate(() => navigator.clipboard.writeText(""));
  const tappedAt = Date.now();
  await copyLinkButton(page).click();
  const end = await copiedEnd(page);
  expect(Math.abs(end - (tappedAt + 7 * DAY))).toBeLessThan(60_000);
  expect(savedEnds()).toContain(end);
});

test("changing the time after sending makes a longer link: the copied link ends last, and the sent-before line shows until it is copied", async ({
  page,
  context,
}) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await openSheetAfterReload(page, { name: "Longer time" });
  await page.evaluate(() => navigator.clipboard.writeText(""));
  await copyLinkButton(page).click();
  const firstEnd = await copiedEnd(page);

  await page.getByRole("button", { name: copyText("invite.change_time"), exact: true }).click();
  await expect(page.locator('[data-invite-part="time"]')).toBeVisible();
  const tappedAt = Date.now();
  // A tap makes a second, longer link and goes back to the link part.
  await page
    .getByRole("button", {
      name: copyText("invite.time_from_now", { time: copyText("invite_link.7_days") }),
      exact: true,
    })
    .click();
  await expect(page.locator('[data-invite-part="link"]')).toBeVisible();
  await expect(page.locator('[data-copy-id="invite.sent_before_stops"]')).toBeVisible();

  await page.evaluate(() => navigator.clipboard.writeText(""));
  await copyLinkButton(page).click();
  const end = await copiedEnd(page);
  expect(end).toBeGreaterThan(firstEnd);
  expect(Math.abs(end - (tappedAt + 7 * DAY))).toBeLessThan(60_000);
  expect(savedEnds()).toContain(end);

  // The copied link is the one that ends last, so the first row and the top line show it.
  await expect(page.locator("[data-link-row]").first()).toHaveAttribute(
    "data-ends-at",
    String(end),
  );
  await expect(page.locator('[data-invite-top="live"]')).toContainText(
    copyText("invite.works_until", { end: "" }).trim(),
  );
  await expect(page.locator('[data-copy-id="invite.sent_before_stops"]')).toBeHidden();
});
