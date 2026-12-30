/**
 * An unblock does not let a blocked person into another album. B is in album 1; B asks
 * to join album 2, B's phone sleeps before A answers, A accepts, A blocks B and unblocks
 * B, and B wakes up: B is not in album 2 and has to ask again. A new ask that A accepts
 * lets B in. `pnpm test:e2e-p2p -g "unblock"`.
 */
import { copyText } from "../copy.js";
import { albumCard, openPeopleOf } from "../album-pages.ts";
import { openPersonSheet } from "../person-sheet.js";
import { expect, test } from "../hub/fixtures.ts";
import {
  askToJoin,
  copyInviteLink,
  createAlbum,
  pattern,
  pausePhone,
  resumeAll,
  skipIntro,
} from "./steps.ts";

const ALBUM = "Hike trip";
const ALBUM_2 = "Hike again";
const PHOTO = "hub-unblock.png";
const PHOTO_2 = "hub-unblock-2.png";
const BEN = "Ben Unblock";

test.afterEach(() => resumeAll());

test("an unblock does not let B into another album: B must ask again, and a new ask A accepts lets B in", async ({
  instancePages,
  instances,
}) => {
  // Cause: the test runs two phones through a full join, block, unblock and rejoin over the hub.
  test.setTimeout(420_000);
  const [a, b] = instancePages;
  await skipIntro([a, b]);

  // 1. Album 1: B joins it, so A's People of album 1 lists B and can block them.
  await createAlbum(a, { name: ALBUM, file: PHOTO, colour: 31 });
  const link1 = await copyInviteLink(a);
  await b.goto("/settings");
  const bName = b.getByRole("textbox", { name: copyText("settings.your_name"), exact: true });
  await bName.fill(BEN);
  await b.getByRole("button", { name: copyText("friend_sheet.save"), exact: true }).click();
  await expect(bName).toHaveValue(BEN);
  await askToJoin(b, { link: link1 });
  // Cause: the join request travels over the hub to A's phone.
  await expect(a.getByText(copyText("album.wants_to_join", { folderName: ALBUM }))).toBeVisible({
    timeout: 60_000,
  });
  await a
    .getByRole("button", { name: copyText("album.accept_as_collaborator"), exact: true })
    .click();
  // Cause: the album syncs to B's phone after A accepts.
  await expect(b).toHaveURL(/\/albums\/[^/]+$/, { timeout: 60_000 });

  await openPeopleOf(a, { name: ALBUM });
  const members1 = a.locator("section", {
    has: a.getByRole("heading", { name: copyText("album.members"), exact: true }),
  });
  const benRow1 = members1.getByRole("listitem").filter({ hasText: BEN });
  // Cause: B's member row appears once the membership has synced to A's phone.
  await expect(benRow1.locator("[data-person-open]")).toBeVisible({ timeout: 60_000 });

  // 2. Album 2: B asks to join it, and A sees the ask.
  await createAlbum(a, { name: ALBUM_2, file: PHOTO_2, colour: 32 });
  const link2 = await copyInviteLink(a);
  await askToJoin(b, { link: link2 });
  // Cause: the second join request travels over the hub to A's phone.
  await expect(a.getByText(copyText("album.wants_to_join", { folderName: ALBUM_2 }))).toBeVisible({
    timeout: 60_000,
  });

  // 3. B sleeps before A answers. 4. A accepts in album 2.
  const resumeB = await pausePhone(instances[1]);
  await a
    .getByRole("button", { name: copyText("album.accept_as_collaborator"), exact: true })
    .click();

  // 5. A blocks B in album 1, then unblocks B in Settings.
  await openPeopleOf(a, { name: ALBUM });
  const sheet = await openPersonSheet(benRow1);
  await sheet.getByRole("button", { name: copyText("friend_sheet.block"), exact: true }).click();
  const confirm = a.locator("wa-dialog[open]", {
    hasText: copyText("friend_sheet.block_confirm_title", { name: BEN }),
  });
  await confirm.getByRole("button", { name: copyText("friend_sheet.block"), exact: true }).click();
  // The block is saved before Settings reloads the app: the open sheet now offers Unblock.
  await expect(confirm).toHaveCount(0);
  // Cause: the block is saved on the backend before the sheet offers Unblock, which can take a moment.
  await expect(
    sheet.getByRole("button", { name: copyText("settings_blocked.unblock"), exact: true }),
  ).toBeVisible({ timeout: 20_000 });

  await a.goto("/settings");
  const unblock = a.getByRole("button", {
    name: copyText("settings_blocked.unblock_label", { name: BEN }),
    exact: true,
  });
  // Cause: Settings loads the blocked list from the backend after the reload.
  await expect(unblock).toBeVisible({ timeout: 20_000 });
  await unblock.click();
  // Cause: the unblock is saved on the backend, then the row leaves the list.
  await expect(unblock).toHaveCount(0, { timeout: 20_000 });

  // 6. B wakes. Positive sign first: B's waiting sheet closes, so B has heard from A.
  resumeB();
  // Cause: B's phone has to reconnect to the hub and receive A's answer after waking.
  await expect(b.getByRole("dialog", { name: pattern("invite.waiting_to_join") })).toBeHidden({
    timeout: 60_000,
  });

  // Then B is not in album 2 and its old ask is over.
  await b.goto("/albums");
  await expect(albumCard(b, { name: ALBUM_2 })).toHaveCount(0);
  await expect(b).not.toHaveURL(/\/albums\/[^/]+$/);

  // B asks again; A sees the new ask and accepts; B opens album 2 and sees its photo.
  await askToJoin(b, { link: link2 });
  // Cause: the third join request travels over the hub to A's phone.
  await expect(a.getByText(copyText("album.wants_to_join", { folderName: ALBUM_2 }))).toBeVisible({
    timeout: 60_000,
  });
  await openPeopleOf(a, { name: ALBUM_2 });
  await a
    .getByRole("button", { name: copyText("album.accept_as_collaborator"), exact: true })
    .click();

  // Cause: the album syncs to B's phone after A accepts the new ask.
  await expect(b).toHaveURL(/\/albums\/[^/]+$/, { timeout: 60_000 });
  const bImg = b
    .getByRole("button", { name: copyText("gallery.view", { name: PHOTO_2 }) })
    .locator("img");
  // Cause: the photo has to sync from A's phone before B's gallery shows it.
  await expect(bImg).toBeAttached({ timeout: 60_000 });
  // Cause: the image bytes arrive after the element exists, so B waits for a decoded width.
  await expect
    .poll(() => bImg.evaluate((i: HTMLImageElement) => i.naturalWidth), { timeout: 60_000 })
    .toBeGreaterThan(0);
});
