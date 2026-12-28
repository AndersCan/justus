import { randomBytes } from "node:crypto";
import { expect, test } from "@playwright/test";
import { copyText } from "./copy.js";
import { askFromBox, pattern, words } from "./p2p/steps.js";

test("an expired invite link says so under the box and sends nothing", async ({ page }) => {
  await page.goto("/join");
  const link = `justus://join?i=${"a".repeat(64)}&o=${"b".repeat(64)}&e=1&n=Trip&a=Nils`;
  await page.getByLabel(copyText("albums.invite_link")).fill(link);
  await page.getByRole("button", { name: copyText("albums.ask_to_join"), exact: true }).click();
  await expect(page.getByRole("alert")).toHaveText(
    "This invite link has expired. Ask the person who invited you for a new one.",
  );
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(page.getByLabel(copyText("albums.invite_link"))).toHaveValue(link);
  await expect(page.getByRole("button", { name: /: Trip$/ })).toHaveCount(0);
});

test("text that is not a link says so once pasted, or on Enter, until you type", async ({
  page,
  context,
}) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await page.goto("/join");
  const box = page.getByLabel(copyText("albums.invite_link"));
  const refusal = copyText("join_request.that_invite_doesn_t_look");
  await box.fill("hello");
  await expect(
    page.getByRole("button", { name: copyText("albums.ask_to_join"), exact: true }),
  ).toBeHidden();
  await box.press("Enter");
  await expect(page.getByRole("alert")).toHaveText(refusal);
  await expect(box).toHaveValue("hello");
  await box.press("End");
  await box.pressSequentially("x");
  await expect(page.getByRole("alert")).toHaveCount(0);
  await page.evaluate(() => navigator.clipboard.writeText("see you at eight"));
  await page.getByRole("button", { name: copyText("albums.paste_from_clipboard") }).click();
  await expect(page.getByRole("alert")).toHaveText(refusal);
  await expect(box).toHaveValue("see you at eight");
});

test("asking through a link from a newer Justus says to update, also after a reload", async ({
  page,
}) => {
  const code = randomBytes(32).toString("hex");
  const link = `https://anderscan.github.io/justus/join/#i=${code}&o=${"b".repeat(64)}&v=999&n=Trip&a=Nils`;
  await page.goto("/join");
  await page.getByLabel(copyText("albums.invite_link")).fill(link);
  await askFromBox(page);
  const sheet = page.getByRole("dialog", {
    name: words("invite.update_justus_to_join", { album: "Trip" }),
  });
  await expect(sheet).toBeVisible({ timeout: 15_000 });
  await sheet.getByRole("button", { name: copyText("invite.close") }).click();
  await page.reload();
  const row = page.getByRole("button", {
    name: `${copyText("albums.update_justus_to_send")}: Trip`,
  });
  await row.click();
  await sheet.getByRole("button", { name: copyText("invite.cancel_request") }).click();
  await expect(row).toHaveCount(0);
});

test("a waiting request can be cancelled and asked again", async ({ page }) => {
  const code = Array.from({ length: 64 }, () => Math.floor(Math.random() * 16).toString(16)).join(
    "",
  );
  const link = `justus://join?i=${code}&o=${"b".repeat(64)}&n=Weekend%20away&a=Nils`;
  async function ask() {
    await page.goto("/join");
    await page.getByLabel(copyText("albums.invite_link")).fill(link);
    await askFromBox(page);
    return page.getByRole("dialog", {
      name: words("invite.waiting_to_join", { album: "Weekend away" }),
    });
  }
  const waiting = await ask();
  await expect(waiting).toBeVisible({ timeout: 15_000 });
  await expect(page.getByLabel(copyText("albums.invite_link"))).toHaveValue("");
  await waiting.getByRole("button", { name: copyText("invite.cancel_request") }).click();
  await expect(waiting).toBeHidden();
  const accepting = words("albums.waiting_for_to_accept", {
    owner: words("invite_link.the_person_who_invited_you"),
  });
  const row = page.getByRole("button", { name: `${accepting}: Weekend away` });
  await expect(row).toHaveCount(0);
  await page.reload();
  await expect(row).toHaveCount(0);
  const again = await ask();
  await expect(again).toBeVisible({ timeout: 15_000 });
  await again.getByRole("button", { name: copyText("invite.cancel_request") }).click();
});

test("a friend's link: Paste shows how to copy it, then fills the box", async ({
  page,
  context,
}) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await page.setViewportSize({ width: 360, height: 800 });
  await page.goto("/join");
  await expect(page.getByText(words("albums.your_friend_sends_the_invite"))).toBeVisible();
  const paste = page.getByRole("button", { name: copyText("albums.paste_from_clipboard") });
  const ask = page.getByRole("button", { name: copyText("albums.ask_to_join"), exact: true });
  await expect(paste).toHaveClass(/\bui-btn-primary\b/);
  await expect(ask, "nothing to ask with yet").toBeHidden();
  await page.evaluate(() => navigator.clipboard.writeText(""));
  await paste.click();
  const steps = page.getByRole("status").filter({ hasText: words("albums.copy_the_link_first") });
  await expect(steps).toBeVisible();
  await expect(steps.locator("li")).toHaveCount(3);
  await expect(page.getByRole("alert")).toHaveCount(0);
  const code = Array.from({ length: 64 }, () => Math.floor(Math.random() * 16).toString(16)).join(
    "",
  );
  const link = `justus://join?i=${code}&o=${"b".repeat(64)}&n=Friend%20test&a=Nils`;
  await page.evaluate((text) => navigator.clipboard.writeText(text), link);
  await paste.click();
  await expect(page.getByLabel(copyText("albums.invite_link"))).toHaveValue(link);
  await expect(page.locator("[data-copy-steps] li")).toHaveCount(0);
  await expect(paste, "the link is in the box").toBeHidden();
  // Paste checks the link first, for up to 5 s when the other phone does not answer.
  await expect(page.getByRole("dialog", { name: pattern("invite.ask_to_join") })).toBeVisible({
    timeout: 15_000,
  });
  await expect(page.getByText(words("albums.your_friend_sends_the_invite"))).toBeHidden();
});

test("your album on Sharing opens its People page with the invite sheet on it", async ({
  page,
}) => {
  await page.goto("/sharing");
  await expect(
    page.getByRole("heading", { name: copyText("sharing.join_an_album"), exact: true }),
  ).toBeVisible();
  const row = page.locator("[data-invite-album]").first();
  const name = (await row.locator("span").first().textContent()) ?? "";
  await row.click();
  await expect(page).toHaveURL(/\/sharing\/.+/);
  const title = page.getByRole("heading", {
    name: copyText("invite.sheet_title", { name }),
    exact: true,
  });
  await expect(title).toBeVisible();
  await page.getByRole("button", { name: copyText("invite.close"), exact: true }).click();
  await expect(title).toHaveCount(0);
  await expect(page.locator("[data-invite-open]")).toBeFocused();
  await page.goBack();
  await page.goForward();
  await expect(page.locator("[data-invite-open]")).toBeVisible();
  await expect(title).toHaveCount(0);
});
