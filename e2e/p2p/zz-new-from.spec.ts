/**
 * Three phones: Ben scrolls Photos > All while Ada and Cy's photos are new, then the album reads
 * "3 new from Ada, 2 from Cy" and all 5 say New until he leaves and reopens it.
 *
 * Named to run after every other p2p spec: it leaves Ada, Ben and Cy in one album, and the specs
 * that start with fresh phones (who-joined) must not meet those peers.
 *
 *   pnpm test:e2e-p2p -g "new from"
 */
import type { Page } from "@playwright/test";
import { expect, test } from "../hub/fixtures.ts";
import { pngOf, runColour } from "../add-photos.js";
import { askToJoin, copyInviteLink, createAlbum, setName, skipIntro, words } from "./steps.ts";

interface LetInOptions {
  joiner: Page;
  album: string;
  button: string;
}

interface FilesOptions {
  from: number;
}

async function letIn(a: Page, options: LetInOptions) {
  const { joiner, album, button } = options;
  const link = await copyInviteLink(a);
  await askToJoin(joiner, { link });
  // 60 s: the join request travels over the hub to Ada's phone.
  await expect(a.getByText(words("album.wants_to_join", { folderName: album }))).toBeVisible({
    timeout: 60_000,
  });
  await a.getByRole("button", { name: words(button), exact: true }).click();
  await a
    .getByRole("link", { name: words("album.see_photos_in_this_album") })
    .first()
    .click();
  // 60 s: the album syncs to the joiner after Ada accepts.
  await expect(joiner).toHaveURL(/\/albums\/[^/]+$/, { timeout: 60_000 });
}

test("new from: Ben scrolls Photos > All, then the album reads 3 new from Ada, 2 from Cy and all 5 say New", async ({
  instancePages,
}) => {
  test.setTimeout(240_000);
  const [a, b, c] = instancePages;
  const run = Date.now().toString(36);
  const album = `New from ${run}`;
  const adaFiles = [1, 2, 3].map((i) => `${run}-ada-${i}.png`);
  const cyFiles = [1, 2].map((i) => `${run}-cy-${i}.png`);
  await skipIntro([a, b, c]);
  await setName(a, { name: "Ada" });
  await setName(b, { name: "Ben" });
  await setName(c, { name: "Cy" });
  await createAlbum(a, { name: album, file: `${run}-first.png`, colour: 71 });
  await letIn(a, { joiner: b, album, button: "album.accept_as_viewer" });
  await letIn(a, { joiner: c, album, button: "album.accept_as_collaborator" });
  // Ben's phone has to have shown the album's first photo: what a phone lists first is never New.
  const first = b.locator(`img[alt="${run}-first.png"]`);
  await expect(first).toBeAttached({ timeout: 60_000 });
  await expect
    .poll(() => first.evaluate((img: HTMLImageElement) => img.naturalWidth), { timeout: 60_000 })
    .toBeGreaterThan(0);
  await b.close();

  function files(names: string[], options: FilesOptions) {
    const { from } = options;
    return names.map((name: string, i: number) => ({
      name,
      mimeType: "image/png",
      buffer: pngOf(...runColour(from + i)),
    }));
  }
  await a.setInputFiles("input[type=file]", files(adaFiles, { from: 72 }));
  await c.setInputFiles("input[type=file]", files(cyFiles, { from: 80 }));

  const ben = await instancePages[1].context().newPage();
  await ben.goto("/");
  const runTiles = ben
    .locator("[data-photo-tile]")
    .filter({ has: ben.locator(`img[alt^="${run}-"]`) });
  const adaCyTiles = runTiles.filter({ has: ben.locator(`img[alt*="-ada-"], img[alt*="-cy-"]`) });
  // 90 s: photos from Ada and Cy, and the first one, cross the hub to Ben's phone.
  await expect(runTiles).toHaveCount(6, { timeout: 90_000 });
  const marks = adaCyTiles.locator('[data-copy-id="gallery.new_photo"]');
  await expect(marks).toHaveCount(5);
  // Ben stays on All past the look rule (1 s on screen, sent 1 s later): All must not clear New.
  await ben.waitForTimeout(2_500);

  await ben
    .getByRole("link", { name: words("gallery.albums"), exact: true })
    .first()
    .click();
  const card = ben.locator("[data-album-card]", { hasText: album });
  await card.click();
  await expect(ben.locator("[data-new-photos-line]")).toHaveText(
    words("gallery.new_from_first", { count: 3, name: "Ada" }) +
      words("gallery.new_from_next", { count: 2, name: "Cy" }),
  );
  await expect(marks).toHaveCount(5);

  await ben.locator('[data-copy-id="gallery.all_albums"]').click();
  await card.click();
  await expect(runTiles).toHaveCount(6);
  await expect(ben.locator("[data-new-photos-line]")).toHaveCount(0);
  await expect(marks).toHaveCount(0);
});
