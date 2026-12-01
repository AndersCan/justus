/**
 * Three real bare instances: Ada has Ben saved as a friend and Cara in her Trip album. Ada's
 * Add a friend sheet says Ben will see the names, Ben's invite reads "With Cara", and he joins.
 * Sorts after join-flow: its first-run test needs the third phone without an album.
 *
 *   pnpm test:e2e-p2p e2e/p2p/who-is-in.spec.ts
 */
// @ts-nocheck: the hub fixtures are untyped .mjs
import { expect, test } from "../hub/fixtures.mjs";
import {
  askToJoin,
  copyInviteLink,
  createAlbum,
  removeAllFriends,
  resumeAll,
  setName,
  skipIntro,
  words,
} from "./steps";

test.afterEach(() => resumeAll());

test("Ben's invite to Trip reads who is already in, Ada's sheet says so, and Ben joins", async ({
  instancePages,
}) => {
  test.setTimeout(300_000);
  const [a, b, c] = instancePages;
  const run = Date.now().toString(36);
  const ben = "Ben";
  const cara = "Cara";
  const first = `First ${run}`;
  const trip = `Trip ${run}`;
  await skipIntro([a, b, c]);
  await removeAllFriends(a);
  await setName(a, "Ada");
  await setName(b, ben);
  await setName(c, cara);

  // Ben joins First and Ada saves him as a friend.
  await createAlbum(a, first, `first-${run}.png`, 31);
  await askToJoin(b, await copyInviteLink(a), first);
  const accept = words("album.accept_as_collaborator");
  await expect(a.getByRole("button", { name: accept, exact: true }), "Ben asks").toBeVisible({
    timeout: 60_000,
  });
  await a.getByRole("button", { name: accept, exact: true }).click();
  await expect(b, "Ben lands in First").toHaveURL(/\/albums\/[^/]+$/, { timeout: 60_000 });
  const members = a.locator("section", {
    has: a.getByRole("heading", { name: words("album.members") }),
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
  await createAlbum(a, trip, `trip-${run}.png`, 52);
  await askToJoin(c, await copyInviteLink(a), trip);
  await expect(a.getByRole("button", { name: accept, exact: true }), "Cara asks").toBeVisible({
    timeout: 60_000,
  });
  await a.getByRole("button", { name: accept, exact: true }).click();
  await expect(c, "Cara lands in Trip").toHaveURL(/\/albums\/[^/]+$/, { timeout: 60_000 });

  // Ada adds Ben as a viewer; her sheet says he sees the names first.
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
});
