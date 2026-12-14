/** Ben joins two of Ada's albums and she saves him as a friend; removing him with "Also remove" ticked empties both Members lists of him. */
// @ts-nocheck: this spec is not yet type-checked against the typed hub fixtures
import { copyText } from "../copy.js";
import type { Page } from "@playwright/test";
import { expect, test } from "../hub/fixtures.ts";
import {
  askToJoin,
  copyInviteLink,
  createAlbum,
  pattern,
  removeAllFriends,
  setName,
  skipIntro,
  words,
} from "./steps";

const SUMMER = "Friend Summer";
const WINTER = "Friend Winter";

/** Ada makes an album, Ben joins it by link, and Ada's album id comes back. */
interface JoinOptions {
  a: Page;
  b: Page;
  name: string;
  file: string;
  colour: number;
}

async function joinAlbum(options: JoinOptions) {
  const { a, b, name, file, colour } = options;
  await createAlbum(a, name, file, colour);
  const albumId = new URL(a.url()).pathname.split("/").pop();
  const link = await copyInviteLink(a);
  await askToJoin(b, link, name);
  // 60 s: the join request travels over the hub to Ada's phone.
  const asks = a.getByText(words("album.wants_to_join", { folderName: name }));
  await expect(asks, `join ${name} · Ada: request`).toBeVisible({
    timeout: 60_000,
  });
  await a.getByRole("button", { name: words("album.accept_as_collaborator"), exact: true }).click();
  // 60 s: the album syncs to Ben's phone after Ada accepts.
  await expect(b, `join ${name} · Ben: album opens`).toHaveURL(/\/albums\/[^/]+$/, {
    timeout: 60_000,
  });
  await expect(
    b.getByRole("button", { name: copyText("gallery.view", { name: file }) }),
    `join ${name} · Ben: photo`,
  ).toBeVisible({ timeout: 60_000 });
  return albumId;
}

test("Ada removes Ben from friends with the box ticked, and both albums lose him", async ({
  instancePages,
}) => {
  test.setTimeout(900_000);
  const [a, b] = instancePages;
  await skipIntro([a, b]);
  await setName(a, "Ada");
  await setName(b, "Ben");
  await removeAllFriends(a);
  const run = Date.now();
  const summerId = await joinAlbum({
    a,
    b,
    name: SUMMER,
    file: `friend-summer-${run}.png`,
    colour: 41,
  });
  const winterId = await joinAlbum({
    a,
    b,
    name: WINTER,
    file: `friend-winter-${run}.png`,
    colour: 42,
  });

  // Ada saves Ben as a friend from Winter's Members.
  await a.goto(`/sharing/${winterId}`);
  const members = a.locator("section", {
    has: a.getByRole("heading", { name: words("album.members") }),
  });
  // 60 s: only a connected member's row can be tapped, once Ben's phone is reached.
  const tap = members
    .locator("li", { has: a.locator(`[role="img"][aria-label="${words("people.connected")}"]`) })
    .filter({ hasText: "Ben" })
    .getByRole("button")
    .first();
  await expect(tap, "Winter · Ada's Members: Ben's row").toBeVisible({ timeout: 60_000 });
  await tap.click();
  const add = a.getByRole("button", { name: words("friend_sheet.add_to_friends"), exact: true });
  await add.click();
  await a.getByRole("textbox", { name: words("friend_sheet.name"), exact: true }).fill("Ben");
  await a.getByRole("button", { name: words("friend_sheet.save"), exact: true }).click();
  await expect(
    a.getByText(words("friend_sheet.saved_as_a_friend", { name: "Ben" })),
    "Ben saved as a friend",
  ).toBeVisible();

  await a.goto("/settings");
  await a
    .getByRole("button", { name: words("settings_friends.remove_label", { name: "Ben" }) })
    .click();
  const dialog = a.locator("wa-dialog[open]");
  // Earlier specs may leave Ben in older albums, so the label is matched, not pinned.
  const box = dialog.getByRole("checkbox", { name: pattern("settings_friends.also_remove") });
  await expect(box, "dialog: box").not.toBeChecked();
  await box.check();
  await dialog.getByRole("button", { name: words("settings_friends.remove"), exact: true }).click();
  const toastStart = words("friend_sheet.removed_from_friends_and", { name: "Ben" }).split(
    "{albums}",
  )[0];
  // 180 s: each album moves to new drives before the toast.
  // An earlier spec's ask can still be on screen as a toast of its own.
  await expect(
    a.locator(".justus-toast", { hasText: toastStart }),
    "removed · Ada's toast",
  ).toBeVisible({ timeout: 180_000 });

  for (const id of [summerId, winterId]) {
    await a.goto(`/sharing/${id}`);
    // 60 s: the list drops Ben once the removal is recorded.
    await expect(
      members.locator("[data-member-key]"),
      `${id} · Ada's Members: only Ada`,
    ).toHaveCount(1, { timeout: 60_000 });
    await expect(members.getByText("Ben"), `${id} · Ada's Members: no Ben`).toHaveCount(0);
  }
});
