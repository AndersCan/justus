/** Ada and Ben share no album. Ben opens Ada's friend link and accepts, both see it, and Ada's album invite then reaches Ben: `pnpm test:e2e-p2p -g "friend link"`. */
import { createAlbum, removeAllFriends, setName, skipIntro, words } from "./steps.ts";
import { expect, test } from "../hub/fixtures.ts";

test("A friend link makes two people friends without an album", async ({ instancePages }) => {
  test.setTimeout(180_000);
  const [a, b] = instancePages;
  const run = Date.now().toString(36);
  await skipIntro([a, b]);
  await removeAllFriends(a);
  await removeAllFriends(b);
  await setName(a, { name: "Ada" });
  await setName(b, { name: "Ben" });
  await a.context().grantPermissions(["clipboard-read", "clipboard-write"]);

  await a.goto("/settings");
  await a.getByRole("button", { name: words("friend_link.add_a_friend"), exact: true }).click();
  const share = a.getByRole("dialog", { name: words("friend_link.add_a_friend"), exact: true });
  await expect(share.getByRole("img", { name: words("friend_link.qr_code") })).toBeVisible();
  await share.getByRole("button", { name: words("invite.copy_link"), exact: true }).click();
  await expect(a.getByText(words("friend_link.copied"))).toBeVisible();
  const link = await a.evaluate(() => navigator.clipboard.readText());

  // The join page hands the app the same fields in this form.
  await b.goto(`/join?${link.slice(link.indexOf("#") + 1)}`);
  const asked = b.getByRole("dialog", {
    name: words("friend_link.wants_to_be_friends", { name: "Ada" }),
  });
  await asked.getByRole("button", { name: words("album.accept"), exact: true }).click();

  const added = a.getByRole("dialog", {
    name: words("friend_link.is_your_friend", { name: "Ben" }),
  });
  await expect(added, "Ben's accept reaches Ada").toBeVisible({ timeout: 60_000 });
  const idOnAda = await added.locator("[data-friend-words]").textContent();
  const friends = b.getByRole("dialog", {
    name: words("friend_link.you_are_friends", { name: "Ada" }),
  });
  await expect(friends, "Ada's answer reaches Ben").toBeVisible({ timeout: 60_000 });
  const idOnBen = await friends.locator("[data-friend-words]").textContent();
  await added.getByRole("button", { name: words("invite.close"), exact: true }).click();
  await friends.getByRole("button", { name: words("invite.close"), exact: true }).click();

  await b.goto("/settings");
  await expect(b.locator("[data-own-words]"), "Ada was shown Ben's own ID").toHaveText(
    idOnAda ?? "",
  );
  await expect(b.locator("[data-friend-open]").filter({ hasText: "Ada" })).toBeVisible();

  await expect(a.locator("[data-own-words]"), "Ben was shown Ada's own ID").toHaveText(
    idOnBen ?? "",
  );

  const winter = `Winter ${run}`;
  await createAlbum(a, { name: winter, file: `winter-${run}.png`, colour: 41 });
  await a.goto("/settings");
  await a.locator("[data-friend-open]").filter({ hasText: "Ben" }).click();
  await a
    .getByRole("dialog", { name: "Ben", exact: true })
    .getByRole("button", {
      name: words("friend_sheet.add_to_album_label", { name: "Ben", albumName: winter }),
      exact: true,
    })
    .click();
  await a
    .getByRole("button", {
      name: words("add_friend_sheet.add_as_collaborators", { names: "Ben" }),
      exact: true,
    })
    .click();
  await b.goto("/sharing");
  await expect(
    b.locator('li[data-motion-key^="invite:"]').filter({ hasText: winter }),
    "Ada's invite reaches Ben",
  ).toBeVisible({ timeout: 60_000 });

  // Later tests use these phones and make the same two people friends.
  await removeAllFriends(a);
  await removeAllFriends(b);
});
