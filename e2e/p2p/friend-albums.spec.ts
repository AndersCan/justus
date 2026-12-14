/** Ada reads in Ben's friend sheet (Settings > Friends) that they share Summer, adds him to Winter from there, and Ben's Sharing tab shows the invite: `pnpm test:e2e-p2p -g "friend's sheet lists"`. */
// @ts-nocheck: this spec is not yet type-checked against the typed hub fixtures
import {
  askToJoin,
  copyInviteLink,
  createAlbum,
  removeAllFriends,
  setName,
  skipIntro,
  words,
} from "./steps";
import { expect, test } from "../hub/fixtures.ts";

test("A friend's sheet lists the albums you share and adds them to another", async ({
  instancePages,
}) => {
  test.setTimeout(240_000);
  const [a, b] = instancePages;
  const run = Date.now().toString(36);
  const ben = "Ben";
  const summer = `Summer ${run}`;
  const winter = `Winter ${run}`;
  await skipIntro([a, b]);
  await removeAllFriends(a);
  await setName(a, "Ada");
  await setName(b, ben);

  await createAlbum(a, winter, `winter-${run}.png`, 41);
  await createAlbum(a, summer, `summer-${run}.png`, 42);
  await askToJoin(b, await copyInviteLink(a), summer);
  const accept = words("album.accept_as_collaborator");
  await expect(
    a.getByRole("button", { name: accept, exact: true }),
    "Ben's ask reaches Ada",
  ).toBeVisible({
    timeout: 60_000,
  });
  await a.getByRole("button", { name: accept, exact: true }).click();
  await expect(b, "Ada's accept reaches Ben").toHaveURL(/\/albums\/[^/]+$/, { timeout: 60_000 });

  const members = a.locator("section", {
    has: a.getByRole("heading", { name: words("album.members") }),
  });
  const tap = members.locator("li").filter({ hasText: ben }).getByRole("button").first();
  await expect(tap, "Ben's name reaches Ada's Members").toContainText(
    words("friend_sheet.add_to_friends"),
    {
      timeout: 60_000,
    },
  );
  await tap.click();
  await a.getByRole("button", { name: words("friend_sheet.add_to_friends"), exact: true }).click();
  await a.getByRole("textbox", { name: words("friend_sheet.name"), exact: true }).fill(ben);
  await a.getByRole("button", { name: words("friend_sheet.save"), exact: true }).click();
  await expect(a.getByText(words("friend_sheet.saved_as_a_friend", { name: ben }))).toBeVisible();

  await a.goto("/settings");
  await a.locator("[data-friend-open]").filter({ hasText: ben }).click();
  const sheet = a.getByRole("dialog", { name: ben, exact: true });
  await expect(
    sheet.locator("[data-friend-shared]").getByText(summer, { exact: true }),
  ).toBeVisible();
  function add(albumName) {
    const name = words("friend_sheet.add_to_album_label", { name: ben, albumName });
    return sheet.getByRole("button", { name, exact: true });
  }
  await expect(add(summer), "Summer is not offered").toHaveCount(0);

  await add(winter).click();
  const addSheet = a.getByRole("dialog", {
    name: words("add_friend_sheet.add_a_friend_to", { albumName: winter }),
  });
  await expect(addSheet.getByRole("checkbox", { name: ben })).toBeChecked();
  await addSheet
    .getByRole("button", {
      name: words("add_friend_sheet.add_as_collaborators", { names: ben }),
      exact: true,
    })
    .click();
  await expect(
    a.getByText(words("add_friend_sheet.asked_to_join_as_collaborators", { names: ben })),
  ).toBeVisible({
    timeout: 60_000,
    message: "Ada's ask reaches Ben's phone",
  });

  await b.goto("/sharing");
  await expect(
    b
      .locator('li[data-motion-key^="invite:"]')
      .filter({ hasText: winter })
      .getByRole("button", { name: words("albums.join_2") }),
    "Ada's invite reaches Ben",
  ).toBeVisible({ timeout: 60_000 });

  // A presence push does not refresh the sheet: reopen it.
  await a.locator("[data-friend-open]").filter({ hasText: ben }).click();
  await expect(add(winter), "Winter is not offered twice").toHaveCount(0);

  await removeAllFriends(a);
});
