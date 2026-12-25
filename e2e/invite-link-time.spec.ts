import { openPeople } from "./album-pages.ts";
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

test("copies a link that works for the time picked while its end time saved", async ({
  page,
  context,
}) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await holdFirstLinkSave(page, { holdMs: 3000 });
  await page.goto("/albums");
  await page.locator("[data-album-card]").first().click();
  await openPeople(page);
  await expect(
    page.getByRole("heading", { name: copyText("album.members"), exact: true }),
  ).toBeVisible({
    timeout: 20_000,
  });
  await page.reload();
  await openInviteSheet(page);
  // With a link already shown, the picker is folded away with the button that makes another one.
  const fold = page.locator("[data-new-link] summary");
  if (await fold.isVisible()) {
    await fold.click();
    // The buttons that send the older link are out of the way, so the time picked is the time sent.
    await expect(page.locator("[data-send-link]")).toBeHidden();
  }
  const picker = page.getByRole("combobox", { name: copyText("invite.link_works_for") });
  await expect(picker).toHaveValue("1d");
  const another = page.locator('button:has([data-copy-id="invite.make_and_copy_link"])');
  if (await another.isVisible()) await picker.selectOption("7d");
  await page.evaluate(() => navigator.clipboard.writeText(""));
  const tappedAt = Date.now();
  const first = page.locator(
    'button:has([data-copy-id="invite.copy_invite_link"]), button:has([data-copy-id="invite.copy_link"])',
  );
  if (await another.isVisible()) {
    await another.click();
    // Making the link folds the part with the picker away; open it to pick another time while the save runs.
    await fold.click();
  } else await first.first().click();
  await picker.selectOption("7d");
  await expect(picker).toHaveValue("7d");
  await expect(page.locator("[data-link-row]").first()).toBeVisible({
    timeout: 10_000,
  });
  await expect
    .poll(() => page.evaluate(() => navigator.clipboard.readText()), { timeout: 10_000 })
    .toMatch(/[#&]e=\d+/);
  const link = await page.evaluate(() => navigator.clipboard.readText());
  const end = Number(/[#&]e=(\d+)/.exec(link)?.[1]) * 1000;
  expect(Math.abs(end - (tappedAt + 7 * DAY))).toBeLessThan(60_000);
  expect(savedEnds()).toContain(end);
});
