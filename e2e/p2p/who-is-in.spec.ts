/**
 * Test 1, three real bare instances: Ada has Ben saved as a friend and Cara in her Trip album. Ada's
 * Add a friend sheet says Ben will see the names, Ben's invite reads the one-friend line with Cara, and he joins.
 * Sorts after join-flow: its first-run test needs the third phone without an album.
 *
 *   pnpm test:e2e-p2p e2e/p2p/who-is-in.spec.ts
 */
import { copyText } from "../copy.js";
import { openInviteSheet } from "../invite-sheet.ts";
import type { Page } from "@playwright/test";
import { expect, test } from "../hub/fixtures.ts";
import {
  askToJoin,
  copyInviteLink,
  createAlbum,
  removeAllFriends,
  resumeAll,
  setName,
  skipIntro,
  words,
} from "./steps.ts";

declare global {
  interface Window {
    __sent?: string;
  }
}

/** The first link in the text the phone's share sheet was given, if one was shared yet. */
async function sharedInviteLink(page: Page): Promise<string | undefined> {
  const sent = await page.evaluate(() => window.__sent);
  return sent?.match(/https:\/\/\S+/)?.[0];
}

test.afterEach(() => resumeAll());

test("Ben's invite to Trip reads who is already in, Ada's sheet says so, and Ben joins", async ({
  instancePages,
}) => {
  test.setTimeout(420_000);
  const [a, b, c] = instancePages;
  const run = Date.now().toString(36);
  const ben = "Ben";
  const cara = "Cara";
  const first = `First ${run}`;
  const trip = `Trip ${run}`;
  await skipIntro([a, b, c]);
  await removeAllFriends(a);
  await setName(a, { name: "Ada" });
  await setName(b, { name: ben });
  await setName(c, { name: cara });

  // Ben joins First and Ada saves him as a friend.
  await createAlbum(a, { name: first, file: `first-${run}.png`, colour: 31 });
  await askToJoin(b, { link: await copyInviteLink(a) });
  const accept = words("album.accept_as_collaborator");
  await expect(a.getByRole("button", { name: accept, exact: true }), "Ben asks").toBeVisible({
    timeout: 60_000,
  });
  await a.getByRole("button", { name: accept, exact: true }).click();
  await expect(b, "Ben lands in First").toHaveURL(/\/albums\/[^/]+$/, { timeout: 60_000 });
  const members = a.locator("section", {
    has: a.getByRole("heading", { name: words("album.members"), exact: true }),
  });
  // Only a connected member can be tapped.
  const tap = members
    .locator("li", { has: a.locator(`[role="img"][aria-label="${words("people.connected")}"]`) })
    .filter({ hasText: ben })
    .getByRole("button")
    .first();
  await expect(tap).toBeVisible({ timeout: 60_000 });
  await tap.click();
  await a.getByRole("button", { name: words("friend_sheet.add_to_friends"), exact: true }).click();
  await a.getByRole("textbox", { name: words("friend_sheet.name"), exact: true }).fill(ben);
  await a.getByRole("button", { name: words("friend_sheet.save"), exact: true }).click();
  await expect(a.getByText(words("friend_sheet.saved_as_a_friend", { name: ben }))).toBeVisible();

  // Cara joins Trip.
  await createAlbum(a, { name: trip, file: `trip-${run}.png`, colour: 52 });
  await askToJoin(c, { link: await copyInviteLink(a) });
  await expect(a.getByRole("button", { name: accept, exact: true }), "Cara asks").toBeVisible({
    timeout: 60_000,
  });
  await a.getByRole("button", { name: accept, exact: true }).click();
  await expect(c, "Cara lands in Trip").toHaveURL(/\/albums\/[^/]+$/, { timeout: 60_000 });

  // Ada adds Ben as a viewer; her sheet says he sees the names first.
  await openInviteSheet(a);
  await a.getByRole("button", { name: words("invite.add_a_friend") }).click();
  await expect(
    a.getByRole("dialog").locator(`[data-copy-id="add_friend_sheet.they_see_who_is_in"]`),
  ).toHaveText(words("add_friend_sheet.they_see_who_is_in", { albumName: trip }));
  await a.getByRole("dialog").getByRole("checkbox", { name: ben }).check();
  await a
    .getByRole("button", {
      name: words("add_friend_sheet.add_as_viewers", { names: ben }),
      exact: true,
    })
    .click();

  // Ben's invite names Cara, and he joins.
  await b.goto("/sharing");
  const row = b.locator('li[data-motion-key^="invite:"]').filter({ hasText: trip });
  await expect(row.locator("[data-invite-people]"), "Ben's invite names Cara").toHaveText(
    words("albums.invite_with_one", { a: cara }),
    { timeout: 60_000 },
  );
  await row.getByRole("button", { name: words("albums.join_2") }).click();
  await expect(b, "Ben lands in Trip").toHaveURL(/\/albums\/[^/]+$/, { timeout: 60_000 });

  // Ada invites Ben to Winter and he declines.
  const winter = `Winter ${run}`;
  await createAlbum(a, { name: winter, file: `winter-${run}.png`, colour: 94 });
  await a.getByRole("link", { name: new RegExp(`^${words("gallery.invite_members")}`) }).click();
  async function addBen() {
    await openInviteSheet(a);
    await a.getByRole("button", { name: words("invite.add_a_friend") }).click();
    await a.getByRole("dialog").getByRole("checkbox", { name: ben }).check();
    await a
      .getByRole("button", {
        name: words("add_friend_sheet.add_as_viewers", { names: ben }),
        exact: true,
      })
      .click();
  }
  await addBen();
  await b.goto("/sharing");
  const offered = b.locator('li[data-motion-key^="invite:"]').filter({ hasText: winter });
  const decline = offered.getByRole("button", {
    name: words("albums.decline_invite_label", { owner: "Ada", albumName: winter }),
    exact: true,
  });
  await expect(decline, "Ada's invite travels to Ben").toBeVisible({ timeout: 60_000 });
  await decline.click();
  await expect(offered, "the row goes").toHaveCount(0);

  const declined = a.locator("[data-declined-friend]");
  await expect(declined, "Ben's No travels to Ada").toContainText(
    words("member.declined_your_invite"),
    { timeout: 60_000 },
  );
  await declined
    .getByRole("button", { name: words("invite.clear_name_s_declined_invite", { name: ben }) })
    .click();
  await expect(declined, "Clear takes the row away").toHaveCount(0);

  // Invited again, Ben gets the row back; Ada takes it back so no invite is left behind.
  await addBen();
  await expect(decline, "the new invite travels to Ben").toBeVisible({ timeout: 60_000 });
  await expect(offered.getByRole("button", { name: words("albums.join_2") })).toBeVisible();
  const takeBack = a.getByRole("button", {
    name: words("invite.take_back_name_s_invite", { name: ben }),
    exact: true,
  });
  await takeBack.click();
  await expect(offered, "the take back travels to Ben").toHaveCount(0, { timeout: 60_000 });
});

test("Ada sends the link from People, and the album page says who is in Summer on both phones", async ({
  instancePages,
}) => {
  test.setTimeout(150_000);
  const [a, b] = instancePages;
  const run = Date.now().toString(36);
  const summer = `Summer ${run}`;
  await skipIntro([a, b]);
  // The phone's share list: keeps what Ada sends.
  await a.addInitScript(() => {
    navigator.share = (data) => {
      if (!data) throw new Error("share called without data");
      window.__sent = data.text;
      return Promise.resolve();
    };
  });
  await removeAllFriends(a);
  await removeAllFriends(b);
  await setName(a, { name: "Ada" });
  await setName(b, { name: "Ben" });

  await createAlbum(a, { name: summer, file: `summer-${run}.png`, colour: 73 });
  const albumUrl = a.url();
  const onlyYou = a.getByText(words("gallery.only_you_so_far_invite"), { exact: true });
  await expect(onlyYou, "before the send").toBeVisible();
  await expect(a.locator("[data-who-is-in]"), "alone").toHaveCount(0);
  await a.getByRole("link", { name: words("gallery.invite_members"), exact: true }).click();
  await openInviteSheet(a);
  await a.getByRole("button", { name: words("invite.send_invite_link"), exact: true }).click();
  await expect.poll(() => a.evaluate(() => window.__sent)).toContain("#i=");
  const link = await sharedInviteLink(a);
  if (!link) throw new Error("no invite link in the shared text");
  await a.goto(albumUrl);
  await expect(onlyYou, "after the send, back on the album").toBeVisible({ timeout: 20_000 });
  await a.reload();
  await expect(onlyYou, "after a reload").toBeVisible({ timeout: 20_000 });

  await askToJoin(b, { link });
  await expect(a.locator("[data-request-line]"), "Ben asks").toContainText(
    words("gallery.name_wants_to_join", { name: "Ben" }),
    { timeout: 60_000 },
  );
  await a.getByRole("link", { name: new RegExp(`^${words("gallery.invite_members")}`) }).click();
  await a.getByRole("button", { name: words("album.accept_as_collaborator"), exact: true }).click();

  await expect(b, "Ben lands in Summer").toHaveURL(/\/albums\/[^/]+$/, { timeout: 60_000 });
  await a.goto(albumUrl);
  await expect(a.locator("[data-who-is-in]"), "Ada's page").toHaveText(
    copyText("albums.invite_with_one", { a: "Ben" }),
    {
      timeout: 20_000,
    },
  );
  await expect(b.locator("[data-who-is-in]"), "Ben's page").toHaveText(
    copyText("albums.invite_with_one", { a: "Ada" }),
    {
      timeout: 20_000,
    },
  );
  await expect(onlyYou, copyText("album.name_is_in", { name: "Ben" })).toHaveCount(0);
  await expect(
    b.getByText(words("gallery.only_you_so_far_invite"), { exact: true }),
    "Ben's page",
  ).toHaveCount(0);
});
