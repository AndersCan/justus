/**
 * Two real bare instances: Ada shares a photo to Justus from another app and reads each album row in the sheet. Both albums
 * say only her phone has them; after Ben joins one, that row says its photos go to 1 phone.
 * Run: pnpm test:e2e-p2p e2e/p2p/add-recipients.spec.ts
 */
import { join, resolve } from "node:path";
import type { Page } from "@playwright/test";
import { askToJoin, copyInviteLink, createAlbum, skipIntro, words } from "./steps.ts";
import { expect, test } from "../hub/fixtures.ts";
import { writeSharedBatch } from "../share-in-helper.ts";

const PHOTO = resolve("e2e/fixtures/share-in/share-a.jpg");

interface SheetOptions {
  /** Where Ada's phone keeps what other apps share. */
  cacheDir: string;
}

/** Another app hands Ada's phone a photo and she gets the album sheet; returns the sheet and a row by album name. */
async function openSheet(a: Page, options: SheetOptions) {
  await a.goto("/albums");
  writeSharedBatch(options.cacheDir, [{ path: PHOTO, name: "recipients-add.jpg" }]);
  await a.evaluate(() => dispatchEvent(new CustomEvent("justus:shared")));
  const sheet = a.getByRole("dialog", {
    name: words("share_to_album.add_photos_to", { count: 1 }),
  });
  function row(name: string) {
    return sheet.getByRole("button", {
      name: words("share_to_album.add_photos_to_album", { count: 1, name }),
    });
  }
  return { sheet, row };
}

test("Ada's album sheet says only her phone, then 1 phone once Ben joins", async ({
  instancePages,
  instances,
}) => {
  test.setTimeout(360_000);
  // A retry shares the phones, so each run needs its own album names.
  const run = Date.now().toString(36);
  const SOLO = `Recipients solo ${run}`;
  const TRIP = `Recipients trip ${run}`;
  const [a, b] = instancePages;
  const cacheDir = join(instances[0].storageDir, "cache");
  const onlyYou = words("holders.only_on_your_phone");
  const onePhone = words("add_photos.goes_to_names", { names: "1", n: 1 });
  await skipIntro([a, b]);
  await createAlbum(a, { name: SOLO, file: "recipients-solo.png", colour: 86 });
  await createAlbum(a, { name: TRIP, file: "recipients-trip.png", colour: 87 });

  const before = await openSheet(a, { cacheDir });
  await expect(before.row(SOLO), "before · Ada: solo row").toContainText(onlyYou);
  await expect(before.row(TRIP), "before · Ada: trip row").toContainText(onlyYou);
  await before.sheet.getByRole("button", { name: words("share_to_album.not_now") }).click();
  await expect(before.sheet).toBeHidden();

  await a.goto("/sharing");
  await a
    .getByRole("link", { name: words("albums.photos_in", { name: TRIP }), exact: true })
    .click();
  const link = await copyInviteLink(a);
  await askToJoin(b, { link });
  // 60 s: the join request travels over the hub to Ada's phone.
  await expect(
    a.getByText(words("album.wants_to_join", { folderName: TRIP })),
    "join · Ada: request",
  ).toBeVisible({
    timeout: 60_000,
  });
  await a.getByRole("button", { name: words("album.accept_as_collaborator"), exact: true }).click();
  // 60 s: Ben's phone opens the album once Ada's Accept reaches it.
  await expect(b, "join · Ben: album opens").toHaveURL(/\/albums\/[^/]+$/, { timeout: 60_000 });

  const after = await openSheet(a, { cacheDir });
  // 60 s: the album list counts Ben once his phone is in.
  await expect(after.row(TRIP), "after · Ada: trip row").toContainText(onePhone, {
    timeout: 60_000,
  });
  await expect(after.row(SOLO), "after · Ada: solo row").toContainText(onlyYou);
  // The phones are shared: a photo left waiting would open the sheet in the next spec.
  await after.sheet.getByRole("button", { name: words("share_to_album.not_now") }).click();
  await expect(after.sheet).toBeHidden();
});
