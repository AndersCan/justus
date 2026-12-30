/**
 * Two real bare instances: Ben's phone drops off without saying goodbye (SIGSTOP), and Ada's Delete
 * sheet stops saying "now" within 15 s; the default timeout took 17-18 s. The sheet follows the
 * connection itself, while the Members list keeps a lost phone as connected for 30 s more.
 */
import type { Page } from "@playwright/test";
import { openAlbum, pickFromAlbumMenu } from "../album-pages.ts";
import { expect, test } from "../hub/fixtures.ts";
import {
  askToJoin,
  copyInviteLink,
  createAlbum,
  pausePhone,
  resumeAll,
  setName,
  skipIntro,
  words,
} from "./steps.ts";

const ALBUM = "Silent Lake";

interface SheetDetailOptions {
  now: string;
  later: string;
}

/** The whole Delete sheet detail for one photo, with the given "now" and "later" sentences. */
function sheetDetail(options: SheetDetailOptions) {
  return words("album.the_album_and_its_including", {
    count: words("count.photos", { photos: 1 }),
    ...options,
  })
    .replace(/\s+/g, " ")
    .trim();
}

/** Opens the Delete sheet afresh, since its words are set when it opens, and returns its detail. */
async function deleteSheetText(a: Page) {
  await pickFromAlbumMenu(a, { item: words("album.delete_album") });
  const text = await a.locator('wa-dialog[open] [id^="confirm-detail"]').innerText();
  await a.getByRole("button", { name: words("confirm.keep"), exact: true }).click();
  await expect(a.locator("wa-dialog[open]")).toHaveCount(0);
  return text.replace(/\s+/g, " ").trim();
}

test.afterEach(() => resumeAll());

test("Ben's phone drops off without a goodbye: Ada's Delete sheet stops saying now within 15 s", async ({
  instancePages,
  instances,
}) => {
  test.setTimeout(300_000);
  const [a, b] = instancePages;
  if (!a || !b) throw new Error("two instance pages are needed");
  await skipIntro([a, b]);
  await setName(a, { name: "Ada" });
  await setName(b, { name: "Ben" });
  await createAlbum(a, { name: ALBUM, file: "silent-lake.png", colour: 41 });
  const link = await copyInviteLink(a);
  await askToJoin(b, { link });
  await expect(
    a.getByText(words("album.wants_to_join", { folderName: ALBUM })),
    "join · Ada: request",
  ).toBeVisible({ timeout: 60_000 });
  await a.getByRole("button", { name: words("album.accept_as_collaborator"), exact: true }).click();
  await expect(b, "join · Ben: album opens").toHaveURL(/\/albums\/[^/]+$/, { timeout: 60_000 });
  const members = a.locator("section", {
    has: a.getByRole("heading", { name: words("album.members"), exact: true }),
  });
  const benPresence = members
    .locator("[data-member-key]", { hasText: "Ben" })
    .locator("[data-member-presence]");
  await expect(benPresence, "join · Ada's Members: Ben's row is connected").toHaveCount(0, {
    timeout: 60_000,
  });

  await openAlbum(a);
  expect(await deleteSheetText(a), "Ben connected · Ada's Delete sheet").toEqual(
    sheetDetail({ now: words("album.lose_it_now", { list: "Ben", n: 1 }), later: "" }),
  );

  const resumeBen = await pausePhone(instances[1]);
  try {
    // 15 s: 12 s of silence, then the status push and one more look at the sheet. Less than the 17-18 s of the default timeout.
    await expect
      .poll(() => deleteSheetText(a), {
        message: "Ben silent · Ada's Delete sheet",
        timeout: 15_000,
        intervals: [250],
      })
      .toEqual(
        sheetDetail({
          now: "",
          later: words("album.lose_it_when_they_connect", { list: "Ben", n: 1 }),
        }),
      );
  } finally {
    resumeBen();
  }
});
