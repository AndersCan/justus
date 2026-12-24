/**
 * Two real bare instances: Ben joins Ada's album and adds a photo. His Leave sheet names Ada as losing it now,
 * he leaves, and Ada's album no longer lists his photo.
 *
 *   pnpm test:e2e-p2p e2e/p2p/leave-holders.spec.ts
 */
import { copyText } from "../copy.js";
import { expect, test } from "../hub/fixtures.ts";
import { pngOf, runColour } from "../add-photos.js";
import { spokenSheet } from "../spoken.ts";
import { askToJoin, copyInviteLink, createAlbum, setName, skipIntro, words } from "./steps.ts";

const ALBUM = "Leave trip";
const ADA_FILE = "leave-ada.png";
const BEN_FILE = "leave-ben.png";

test("Ben reads his Leave sheet, leaves, and Ada's album drops his photo", async ({
  instancePages,
}) => {
  test.setTimeout(300_000);
  const [a, b] = instancePages;
  await skipIntro([a, b]);
  await setName(a, { name: "Ada" });
  await setName(b, { name: "Ben" });
  await createAlbum(a, { name: ALBUM, file: ADA_FILE, colour: 71 });

  const link = await copyInviteLink(a);
  await askToJoin(b, { link });
  // 60 s: the join request travels over the hub to Ada's phone.
  await expect(a.getByText(copyText("album.wants_to_join", { folderName: ALBUM }))).toBeVisible({
    timeout: 60_000,
  });
  await a
    .getByRole("button", { name: copyText("album.accept_as_collaborator"), exact: true })
    .click();
  await a
    .getByRole("link", { name: copyText("album.see_photos_in_this_album") })
    .first()
    .click();
  // 60 s: the album and its photo sync to Ben's phone after Ada accepts.
  await expect(b).toHaveURL(/\/albums\/[^/]+$/, { timeout: 60_000 });
  await expect(
    b.getByRole("button", { name: copyText("gallery.view", { name: ADA_FILE }) }),
  ).toBeVisible({
    timeout: 60_000,
  });

  await b.setInputFiles("input[type=file]", {
    name: BEN_FILE,
    mimeType: "image/png",
    buffer: pngOf(...runColour(72)),
  });
  await expect(
    b.getByRole("button", { name: copyText("gallery.view", { name: BEN_FILE }) }).locator("img"),
  ).toBeAttached({
    timeout: 20_000,
  });
  // 60 s: the photo reaches Ada's phone.
  await expect(
    a.getByRole("button", { name: copyText("gallery.view", { name: BEN_FILE }) }),
  ).toBeVisible({
    timeout: 60_000,
  });

  const sheetText = b.locator("wa-dialog[open] p");
  const expected =
    words("album.leave_takes_your_photos", { count: words("count.photos", { photos: 1 }) }) +
    words("album.leave_photos_removed_everywhere", {
      count: words("count.photos", { photos: 1 }),
    }) +
    words("album.leave_lose_them_now", { list: "Ada", n: 1, k: 1 }) +
    words("album.leave_come_back", { adminName: "Ada" });

  async function openSheet() {
    await b.goto("/sharing");
    await b
      .getByRole("link", { name: copyText("albums.invite_members_of", { name: ALBUM }) })
      .click();
    const more = b.getByRole("button", { name: copyText("album.more_options") });
    await expect(more).toBeEnabled({ timeout: 30_000 });
    await more.click();
    await b.getByRole("menuitem", { name: copyText("album.leave_album") }).click();
    return sheetText.innerText({ timeout: 10_000 });
  }
  // The sheet is a snapshot when it opens, so reopen it until Ada's copy and her presence are known.
  await expect
    .poll(
      async () => {
        const text = await openSheet();
        if (text !== expected) {
          await b.getByRole("button", { name: copyText("confirm.keep"), exact: true }).click();
        }
        return text;
      },
      { message: "Ben's Leave sheet", timeout: 90_000, intervals: [1000] },
    )
    .toBe(expected);

  const sheet = await spokenSheet(b);
  expect(sheet.name, "Ben · Leave sheet is named as shown").toBe(
    words("album.leave", { name: ALBUM }),
  );
  expect(sheet.shown.text, "Ben · Leave sheet text").toBe(expected);
  expect(sheet.buttons, "Ben · Keep says the sheet's text").toEqual([
    { name: words("confirm.keep"), description: sheet.shown.text },
    { name: words("album.leave_2"), description: "" },
  ]);

  await b.getByRole("button", { name: copyText("album.leave_2"), exact: true }).click();
  await expect(b).toHaveURL(/\/sharing$/, { timeout: 30_000 });
  await expect(
    b.getByRole("status").filter({ hasText: words("notices.you_left", { albumName: ALBUM }) }),
  ).toBeVisible();

  // 60 s: Ben's phone removes his photo entries and Ada's phone reads the note.
  await expect(
    a.getByRole("button", { name: copyText("gallery.view", { name: BEN_FILE }) }),
  ).toHaveCount(0, {
    timeout: 60_000,
  });
  await expect(
    a.getByRole("button", { name: copyText("gallery.view", { name: ADA_FILE }) }),
  ).toBeVisible();
});
