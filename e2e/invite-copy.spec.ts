import { openPeople } from "./album-pages.ts";
import { expect, test, type Page } from "@playwright/test";
import { copyText } from "./copy.js";
import { openInviteSheet } from "./invite-sheet.ts";

/** Safari's rule: a clipboard write must start inside the tap. */
async function clipboardNeedsTap(page: Page) {
  await page.addInitScript(() => {
    let inTap = false;
    document.addEventListener(
      "click",
      () => {
        inTap = true;
        setTimeout(() => (inTap = false), 0);
      },
      true,
    );
    const real = navigator.clipboard.writeText.bind(navigator.clipboard);
    const refuse = () => Promise.reject(new DOMException("outside the tap", "NotAllowedError"));
    navigator.clipboard.writeText = (v: string) => (inTap ? real(v) : refuse());
    const write = navigator.clipboard.write.bind(navigator.clipboard);
    navigator.clipboard.write = (items: ClipboardItems) => (inTap ? write(items) : refuse());
    (window as unknown as { clearClipboard: () => Promise<void> }).clearClipboard = () => real("");
  });
}

/** Holds the invite link's end-time save for `ms`. */
async function slowLinkSave(page: Page, ms: number) {
  await page.routeWebSocket(/.*/, (ws) => {
    const server = ws.connectToServer();
    ws.onMessage((m) => {
      const text = typeof m === "string" ? m : Buffer.from(m).toString("latin1");
      if (text.includes("photos.saveInviteLink")) setTimeout(() => server.send(m), ms);
      else server.send(m);
    });
    server.onMessage((m) => ws.send(m));
  });
}

for (const [name, hold] of [
  ["one tap on Copy right after a reload copies the link while its end time is still saving", 3000],
  ["one tap on Copy right after a reload copies the link when the save is quick", 0],
] as const) {
  test(name, async ({ page, context }) => {
    await context.grantPermissions(["clipboard-read", "clipboard-write"]);
    await clipboardNeedsTap(page);
    await slowLinkSave(page, hold);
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
    await page.evaluate(() =>
      (window as unknown as { clearClipboard: () => Promise<void> }).clearClipboard(),
    );
    await page
      .locator(
        'button:has([data-copy-id="invite.copy_invite_link"]), button:has([data-copy-id="invite.copy_link"])',
      )
      .first()
      .click();
    await expect
      .poll(() => page.evaluate(() => navigator.clipboard.readText()), { timeout: 10_000 })
      .toMatch(/^https:\/\/anderscan\.github\.io\/justus\/join\/#i=.*[#&]e=\d+/);
    await expect(page.getByText(copyText("invite.invite_link_copied"))).toBeVisible();
  });
}

test("sends a live link again: the main button shares the newest link, and its row fits a 320 px phone", async ({
  page,
  context,
}) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await page.addInitScript(() => {
    const shared: string[] = [];
    (window as unknown as { __shared: string[] }).__shared = shared;
    navigator.share = async (data) => {
      shared.push(data?.text ?? "");
    };
  });
  await page.setViewportSize({ width: 320, height: 640 });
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
  const rows = page.locator("[data-link-row]");
  if ((await rows.count()) === 0) {
    await page.locator('button:has([data-copy-id="invite.copy_link"])').first().click();
    await expect(rows.first()).toBeVisible({ timeout: 10_000 });
  }
  const row = rows.first();
  const endsAt = Number(await row.getAttribute("data-ends-at"));
  // The main button sends the link that ends last, which is the first row.
  await page
    .getByRole("button", { name: copyText("invite.send_invite_link"), exact: true })
    .click();
  await expect
    .poll(() => page.evaluate(() => (window as unknown as { __shared: string[] }).__shared.length))
    .toBe(1);
  const text = await page.evaluate(() => (window as unknown as { __shared: string[] }).__shared[0]);
  expect(text).toMatch(
    /^Join my photo album “.+” on Justus: https:\/\/anderscan\.github\.io\/justus\/join\/#/,
  );
  expect(text).toContain(`e=${endsAt / 1000}`);
  const box = (await row.boundingBox())!;
  for (const button of await row.getByRole("button").all()) {
    const b = (await button.boundingBox())!;
    expect(b.x).toBeGreaterThanOrEqual(box.x - 0.5);
    expect(b.x + b.width).toBeLessThanOrEqual(box.x + box.width + 0.5);
  }
  const textBox = (await row.locator("span").first().boundingBox())!;
  expect(textBox.width).toBeGreaterThanOrEqual(160);
});

test("on a phone, the toast after Copy stands clear of the invite sheet", async ({
  page,
  context,
}) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/albums");
  await page.locator("[data-album-card]").first().click();
  await openPeople(page);
  await openInviteSheet(page);
  await page.locator("[data-send-link] button").first().click();
  const toast = page.locator(".justus-toast");
  await expect(toast).toHaveText(copyText("invite.invite_link_copied"));
  const toastBox = await toast.boundingBox();
  const sheetBox = await page.locator("dialog[open] .ui-sheet").boundingBox();
  expect(toastBox).not.toBeNull();
  expect(sheetBox).not.toBeNull();
  expect((toastBox?.y ?? 0) + (toastBox?.height ?? 0)).toBeLessThanOrEqual(sheetBox?.y ?? 0);
});
