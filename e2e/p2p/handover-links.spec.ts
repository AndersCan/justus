/**
 * Three phones: Ada makes two links and hands her album to Ben. His rows name her, and his card for
 * Cy's ask names the link as its row does; he ends it there.
 */
// @ts-nocheck: the hub fixtures are untyped .mjs
import { copyText } from "../copy.js";
import { askToJoin, copyInviteLink, createAlbum, skipIntro, words } from "./steps";
import { expect, test } from "../hub/fixtures.mjs";

const NAMES = ["Ada", "Ben", "Cy"];

async function setName(page, name) {
  await page.goto("/settings");
  const field = page.getByRole("textbox", { name: copyText("settings.your_name"), exact: true });
  // The saved name loads after the page: filled before it arrives, the field reads "CyCy".
  await expect(field).not.toHaveValue("");
  const was = await field.inputValue();
  // A phone named by an earlier run (--repeat-each) keeps its name; filling it again appends.
  if (was === name) return was;
  await field.fill(name);
  await page.getByRole("button", { name: copyText("friend_sheet.save"), exact: true }).click();
  await expect(field).toHaveValue(name);
  return was;
}

async function openInvite(page, album) {
  await page.goto("/sharing");
  await page
    .getByRole("link", { name: copyText("albums.invite_members_of", { name: album }) })
    .click();
}

test("Ada's links after a handover: Ben reads who made each, his card names Cy's link as its row does, and he ends it", async ({
  instancePages,
  instances,
}) => {
  test.setTimeout(360_000);
  const [a, b, c] = instancePages;
  const phones = [a, b, c];
  const album = `Links ${Date.now().toString(36)}`;
  const beforeNames = [];
  try {
    await skipIntro(phones);
    for (const [index, page] of phones.entries()) {
      beforeNames[index] = await setName(page, NAMES[index]);
    }

    // Ada makes a 1-day link (the default) and a 7-day link.
    await createAlbum(a, album, "links-ada.png", 61);
    const oneDay = await copyInviteLink(a);
    await a.getByRole("combobox", { name: copyText("invite.link_works_for") }).selectOption("7d");
    await a.evaluate(() => navigator.clipboard.writeText(""));
    await a.getByRole("button", { name: words("invite.make_a_new_link"), exact: true }).click();
    await expect.poll(() => a.evaluate(() => navigator.clipboard.readText())).toMatch(/#i=/);
    const sevenDay = await a.evaluate(() => navigator.clipboard.readText());

    // Ben joins through the 7-day link as a Collaborator.
    await askToJoin(b, sevenDay, album);
    await expect(a.getByText(words("album.wants_to_join", { folderName: album }))).toBeVisible({
      timeout: 60_000,
    });
    await a
      .getByRole("button", { name: words("album.accept_as_collaborator"), exact: true })
      .click();
    await expect(b).toHaveURL(/\/albums\/[^/]+$/, { timeout: 60_000 });

    // Ada hands the album to Ben and leaves.
    await openInvite(a, album);
    await expect(
      a
        .locator("li[data-member-key]")
        .filter({ hasText: "Ben" })
        .getByText(words("member.role_collaborator")),
    ).toBeVisible({ timeout: 60_000 });
    const id = new URL(a.url()).pathname.split("/").pop();
    await a.getByRole("button", { name: copyText("album.more_options") }).click();
    await a.getByRole("menuitem", { name: words("album.leave_album") }).click();
    await a.getByRole("button", { name: words("album.hand_over_confirm"), exact: true }).click();
    await expect
      .poll(
        async () => {
          const stateUrl = new URL("/__state", instances[0].url).href;
          const response = await a.context().request.get(stateUrl);
          return (await response.json()).folders.some((f) => f.id === id);
        },
        { message: "the album leaves Ada's phone", timeout: 90_000, intervals: [200] },
      )
      .toBe(false);

    // Ben sees the live invite links heading, each row naming Ada and the kind of link.
    await openInvite(b, album);
    await expect(
      b.getByRole("heading", { name: words("invite.live_invite_links"), exact: true }),
    ).toBeVisible({ timeout: 60_000 });
    const rows = b.locator("[data-link-row]");
    await expect(rows).toHaveCount(2, { timeout: 20_000 });
    // The row's first line, less the time it was made.
    function adas(kindId) {
      const kind = words(kindId);
      return words("invite.link_made_by", { kind, by: "Ada", made: "" });
    }
    // The newest link is listed first.
    await expect(rows.nth(0)).toContainText(adas("link_kind.7_day"));
    await expect(rows.nth(1)).toContainText(adas("link_kind.1_day"));
    const rowName = (await rows.nth(1).innerText()).split("\n")[0].trim();

    // Cy asks through Ada's 1-day link: Ben's card names it as its row does.
    await askToJoin(c, oneDay, album);
    const card = b.locator(".ui-request-card").filter({ hasText: "Cy" });
    // 60 s: Cy's phone re-points the ask from Ada to Ben.
    await expect(card).toContainText(`with the ${rowName}`, { timeout: 60_000 });

    // Ben ends that link from its row: the row and Cy's request go.
    const row = rows.filter({ hasText: rowName });
    await row.getByRole("button", { name: /^End the link that works until/ }).click();
    await b
      .locator("wa-dialog[open]")
      .getByRole("button", { name: words("invite.end_link"), exact: true })
      .click();
    await expect(row).toHaveCount(0, { timeout: 20_000 });
    await expect(card).toHaveCount(0, { timeout: 20_000 });
  } finally {
    for (const [index, page] of phones.entries()) {
      if (beforeNames[index]) await setName(page, beforeNames[index]);
    }
  }
});
