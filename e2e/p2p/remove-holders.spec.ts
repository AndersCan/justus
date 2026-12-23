/**
 * Three real bare instances: Ben opens one of Ada's two photos and adds one, Cy sees it. Ada's Remove sheet says what his phone keeps, that his photo leaves her album now and that Cy's phone drops it now; she removes him and Cy's copy goes. After the removal Ada and Cy each add a photo, which both see and Ben never does.
 */
import { copyText } from "../copy.js";
import { expect, test } from "../hub/fixtures.ts";
import { pngOf, runColour } from "../add-photos.js";
import { spokenSheet } from "../spoken.ts";
import {
  askToJoin,
  closePhoto,
  copyInviteLink,
  createAlbum,
  removeAllFriends,
  setName,
  skipIntro,
  words,
} from "./steps.ts";

/** One holders note to read on Ben's phone: the photo's file, the copy id and its values. */
interface ReadNoteOptions {
  file: string;
  id: string;
  params: Record<string, string>;
}

const ALBUM = "Holiday trip";
const ADA_1 = "remove-ada-1.png";
const ADA_2 = "remove-ada-2.png";
const BEN_FILE = "remove-ben.png";
const ADA_AFTER = "remove-ada-after.png";
const CY_AFTER = "remove-cy-after.png";

test("Ada reads her Remove sheet, removes Ben, and his photo leaves her album and Cy's; Ben's own photo says why only his phone has it", async ({
  instancePages,
}) => {
  test.setTimeout(540_000);
  const [a, b, c] = instancePages;
  await skipIntro([a, b, c]);
  await setName(a, { name: "Ada" });
  await setName(b, { name: "Ben" });
  await setName(c, { name: "Cy" });
  // join-flow saves this phone as "Sam" on Ada's; a friend name wins over "Ben" on her Members row and sheet.
  await removeAllFriends(a);
  await createAlbum(a, { name: ALBUM, file: ADA_1, colour: 81 });
  await a.setInputFiles("input[type=file]", {
    name: ADA_2,
    mimeType: "image/png",
    buffer: pngOf(...runColour(82)),
  });
  await expect(
    a.getByRole("button", { name: copyText("gallery.view", { name: ADA_2 }) }).locator("img"),
    `setup · Ada: ${ADA_2}`,
  ).toBeAttached({
    timeout: 20_000,
  });

  const link = await copyInviteLink(a);
  await askToJoin(b, { link });
  // 60 s: the join request travels over the hub to Ada's phone.
  await expect(
    a.getByText(copyText("album.wants_to_join", { folderName: ALBUM })),
    "join · Ada: request",
  ).toBeVisible({
    timeout: 60_000,
  });
  await a
    .getByRole("button", { name: copyText("album.accept_as_collaborator"), exact: true })
    .click();
  // Ada stays on the request list, or Cy's request would not show below. 60 s: the album and its photos sync to Ben's phone after Ada accepts.
  await expect(b, "join · Ben: album opens").toHaveURL(/\/albums\/[^/]+$/, { timeout: 60_000 });
  await Promise.all(
    [ADA_1, ADA_2].map((file) =>
      expect(
        b.getByRole("button", { name: copyText("gallery.view", { name: file }) }),
        `join · Ben: ${file}`,
      ).toBeVisible({
        timeout: 60_000,
      }),
    ),
  );

  // Ben opens the first photo only, so he holds it in full and has a preview of the second.
  await b.getByRole("button", { name: copyText("gallery.view", { name: ADA_1 }) }).click();
  // 60 s: the full photo can take that long to arrive on a loaded runner.
  await expect(b.locator(".justus-holders-text"), "open · Ben: holders line").toHaveText(
    words("holders.on_and_your_phone", { names: "Ada's" }),
    { timeout: 60_000 },
  );
  await closePhoto(b);

  await askToJoin(c, { link });
  await expect(
    a.getByText(copyText("album.wants_to_join", { folderName: ALBUM })),
    "join · Ada: Cy's request",
  ).toBeVisible({
    timeout: 60_000,
  });
  await a
    .getByRole("button", { name: copyText("album.accept_as_collaborator"), exact: true })
    .click();
  await a
    .getByRole("link", { name: copyText("album.see_photos_in_this_album") })
    .first()
    .click();
  await expect(c, "join · Cy: album opens").toHaveURL(/\/albums\/[^/]+$/, { timeout: 60_000 });

  await b.setInputFiles("input[type=file]", {
    name: BEN_FILE,
    mimeType: "image/png",
    buffer: pngOf(...runColour(83)),
  });
  // 60 s: Ben's photo reaches Ada's and Cy's phones.
  await expect(
    a.getByRole("button", { name: copyText("gallery.view", { name: BEN_FILE }) }),
    "add · Ada: Ben's photo",
  ).toBeVisible({ timeout: 60_000 });
  await expect(
    c.getByRole("button", { name: copyText("gallery.view", { name: BEN_FILE }) }).locator("img"),
    "add · Cy: Ben's photo",
  ).toBeAttached({ timeout: 60_000 });

  await a
    .getByRole("link", { name: /People/ })
    .first()
    .click();
  const rows = a.locator("section", {
    has: a.getByRole("heading", { name: copyText("album.members"), exact: true }),
  });
  const benRow = rows.locator("[data-member-key]", { hasText: "Ben" });
  // The lines for this album, written out: a wording change to the Remove sheet fails here.
  const expected = [
    words("album.remove_phone_keeps", { name: "Ben", count: words("count.photos", { photos: 2 }) }),
    words("album.remove_added_leave_now", {
      count: words("count.photos", { photos: 1 }),
      name: "Ben",
      a: 1,
    }),
    words("album.remove_others_drop_now", { list: "Cy's", n: 1, k: 1 }),
  ].join("\n");

  const sheetText = a.locator("wa-dialog[open] p");
  const openSheet = async () => {
    await benRow.getByRole("button", { name: words("album.remove_name", { name: "Ben" }) }).click();
    return sheetText.innerText({ timeout: 10_000 });
  };
  // The sheet is a snapshot when it opens, so reopen it until Ben's report has reached Ada's phone.
  await expect
    .poll(
      async () => {
        const text = await openSheet();
        if (text !== expected) {
          await a.getByRole("button", { name: copyText("confirm.keep"), exact: true }).click();
        }
        return text;
      },
      { message: "Ada's Remove sheet", timeout: 90_000, intervals: [1000] },
    )
    .toBe(expected);
  const sheet = await spokenSheet(a);
  expect(
    { name: sheet.name, keep: sheet.buttons[0] },
    "Ada · Remove sheet is named as shown and Keep says the sheet's text",
  ).toEqual({
    name: words("album.remove", { name: "Ben" }),
    keep: { name: words("confirm.keep"), description: expected.replaceAll("\n", " ") },
  });

  await a
    .locator("wa-dialog[open]")
    .getByRole("button", { name: copyText("album.remove_2"), exact: true })
    .click();
  // 60 s: the removal is recorded on Ada's phone.
  // Ben's phone may or may not be connected at this moment; either line says he is out.
  const removedLine = { name: "Ben", album: ALBUM };
  await expect(
    a
      .getByText(copyText("album.no_longer_in_phone_on", removedLine))
      .or(a.getByText(copyText("album.no_longer_in_phone_off", removedLine))),
    "remove · Ada",
  ).toBeVisible({
    timeout: 60_000,
  });
  await a.getByRole("link", { name: copyText("album.see_photos_in_this_album") }).click();
  await expect(
    a.getByRole("button", { name: copyText("gallery.view", { name: ADA_1 }) }),
    "after remove · Ada: her photo",
  ).toBeVisible();
  // The sheet said Ben's photos leave her album now and Cy's phone drops them now.
  await expect(
    c.getByRole("button", { name: copyText("gallery.view", { name: BEN_FILE }) }),
    "after remove · Cy: Ben's photo",
  ).toHaveCount(0, { timeout: 30_000 });
  await expect(
    a.getByRole("button", { name: copyText("gallery.view", { name: BEN_FILE }) }),
    "after remove · Ada: Ben's photo",
  ).toHaveCount(0, { timeout: 20_000 });

  // 60 s: Ben's phone reads Ada's removed list over the hub.
  async function readNote(options: ReadNoteOptions) {
    const { file, id, params } = options;
    await b.getByRole("button", { name: copyText("gallery.view", { name: file }) }).click();
    await expect(b.locator(".justus-holders-text"), `after remove · Ben: ${file} row`).toHaveText(
      words("holders.on_your_phone_removed"),
      { timeout: 60_000 },
    );
    await b.locator("[data-holders-row]").click();
    const holders = b.getByRole("dialog", { name: words("photo_holders.who_has_this_photo") });
    await expect(
      holders.locator(`[data-copy-id="${id}"]`),
      `after remove · Ben: ${file} note`,
    ).toHaveText(words(id, params));
    await holders.getByRole("button", { name: words("photo_holders.close") }).click();
    await closePhoto(b);
  }
  await readNote({
    file: BEN_FILE,
    id: "photo_holders.removed_your_photo",
    params: { who: "Ada", whose: "Ada's", album: ALBUM },
  });
  await readNote({
    file: ADA_1,
    id: "photo_holders.removed_other_photo",
    params: { who: "Ada", album: ALBUM },
  });

  // The removal gives the album a new key: Ben's phone must not see what comes after it.
  await a.setInputFiles("input[type=file]", {
    name: ADA_AFTER,
    mimeType: "image/png",
    buffer: pngOf(...runColour(85)),
  });
  // 90 s: Cy's phone follows the album to its new drives and new key first.
  await expect(
    c.getByRole("button", { name: copyText("gallery.view", { name: ADA_AFTER }) }).locator("img"),
    "after remove · Cy: Ada's new photo",
  ).toBeAttached({ timeout: 90_000 });
  await c.setInputFiles("input[type=file]", {
    name: CY_AFTER,
    mimeType: "image/png",
    buffer: pngOf(...runColour(86)),
  });
  await expect(
    a.getByRole("button", { name: copyText("gallery.view", { name: CY_AFTER }) }),
    "after remove · Ada: Cy's new photo",
  ).toBeVisible({ timeout: 60_000 });
  await expect(
    b.getByRole("button", { name: copyText("gallery.view", { name: ADA_AFTER }) }),
    "after remove · Ben: not Ada's new photo",
  ).toHaveCount(0);
  await expect(
    b.getByRole("button", { name: copyText("gallery.view", { name: CY_AFTER }) }),
    "after remove · Ben: not Cy's new photo",
  ).toHaveCount(0);
  await expect(
    c.getByRole("button", { name: copyText("gallery.view", { name: ADA_1 }) }),
    "after remove · Cy: Ada's earlier photo",
  ).toBeVisible();
});

const IN_OUT = "Inside out";

test("Ada lets Ben in and removes him on the same page, and the page stops saying Ben is in", async ({
  instancePages,
}) => {
  test.setTimeout(240_000);
  const [a, b] = instancePages;
  await skipIntro([a, b]);
  await setName(a, { name: "Ada" });
  await setName(b, { name: "Ben" });
  // A friend name from an earlier spec would win over "Ben" on the card.
  await removeAllFriends(a);
  await createAlbum(a, { name: IN_OUT, file: "in-out.png", colour: 84 });
  const link = await copyInviteLink(a);
  await askToJoin(b, { link });
  // 60 s: the join request travels over the hub to Ada's phone.
  await expect(
    a.getByText(copyText("album.wants_to_join", { folderName: IN_OUT })),
    "in-out · Ada: request",
  ).toBeVisible({
    timeout: 60_000,
  });
  await a
    .getByRole("button", { name: copyText("album.accept_as_collaborator"), exact: true })
    .click();
  const card = a.getByText(words("album.name_is_in", { name: "Ben" }), { exact: true });
  await expect(card, "in-out · Ada: Ben is in").toBeVisible({ timeout: 20_000 });
  const members = a.locator("section", {
    has: a.getByRole("heading", { name: copyText("album.members"), exact: true }),
  });
  const benRow = members.locator("[data-member-key]", { hasText: "Ben" });
  // 60 s: Ben's row arrives over the hub; the click waits for it.
  await benRow
    .getByRole("button", { name: words("album.remove_name", { name: "Ben" }) })
    .click({ timeout: 60_000 });
  await a
    .locator("wa-dialog[open]")
    .getByRole("button", { name: copyText("album.remove_2"), exact: true })
    .click();
  // 60 s: the removal is recorded on Ada's phone.
  await expect(benRow, "in-out · Ada: Ben's row goes").toHaveCount(0, { timeout: 60_000 });
  await expect(card, "in-out · Ada: the card goes with his row").toHaveCount(0, {
    timeout: 10_000,
  });
});
