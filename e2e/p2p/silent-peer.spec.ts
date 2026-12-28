/**
 * Two real bare instances: Ben's phone drops off without saying goodbye (SIGSTOP), and Ada's
 * Members list marks him as not connected within 20 s, not the 17-18 s the default timeout took.
 */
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

test.afterEach(() => resumeAll());

test("Ben's phone drops off without a goodbye: Ada's Members shows him not connected within 20 s, and her Delete sheet stops saying now", async ({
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

  const resumeBen = await pausePhone(instances[1]);
  try {
    // 20 s: the connection times out after 12 s of silence, then the row shows Ben as not connected.
    await expect(benPresence, "Ben silent · Ada's Members: Ben's row").toHaveCount(1, {
      timeout: 20_000,
    });
    // The Delete sheet says "now" only for an open connection, so once Ben's is dropped it says "when they connect".
    await openAlbum(a);
    await pickFromAlbumMenu(a, { item: words("album.delete_album") });
    await expect
      .poll(
        async () => {
          const text = await a.locator('wa-dialog[open] [id^="confirm-detail"]').innerText();
          return text.replace(/\s+/g, " ").trim();
        },
        { message: "Ben silent · Ada's Delete sheet", timeout: 10_000, intervals: [500] },
      )
      .toEqual(
        sheetDetail({
          now: "",
          later: words("album.lose_it_when_they_connect", { list: "Ben", n: 1 }),
        }),
      );
    await a.getByRole("button", { name: words("confirm.keep"), exact: true }).click();
  } finally {
    resumeBen();
  }
});
