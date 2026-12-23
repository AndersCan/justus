/**
 * Two real bare instances: Ben has a photo open when Ada deletes its album.
 *
 *   pnpm test:e2e-p2p e2e/p2p/album-gone-photo-open.spec.ts
 */
import type { Page } from "@playwright/test";
import { copyText } from "../copy.js";
import { expect, test } from "../hub/fixtures.ts";
import { askToJoin, copyInviteLink, createAlbum, setName, skipIntro, words } from "./steps.ts";

interface OpenPhotoOptions {
  a: Page;
  b: Page;
  album: string;
  file: string;
  colour: number;
}

/** Ada makes the album and lets Ben in; Ben comes to it from Albums and opens its photo. */
async function benOpensPhoto(options: OpenPhotoOptions) {
  const { a, b, album, file, colour } = options;
  await skipIntro([a, b]);
  await setName(a, { name: "Ada" });
  await setName(b, { name: "Ben" });
  await createAlbum(a, { name: album, file, colour });
  await askToJoin(b, { link: await copyInviteLink(a) });
  // 60 s: the join request travels over the hub to Ada's phone, and the album back to Ben's.
  await a
    .getByRole("button", { name: copyText("album.accept_as_collaborator"), exact: true })
    .click({ timeout: 60_000 });
  await expect(b, "join · Ben: album opens").toHaveURL(/\/albums\/[^/]+$/, { timeout: 60_000 });
  const photo = b.getByRole("button", { name: words("gallery.view", { name: file }) });
  await expect(photo, "join · Ben: photo").toBeVisible({ timeout: 60_000 });
  const { pathname } = new URL(b.url());
  await b.goto("/albums");
  await b.locator(`a[href$="${pathname}"]`).first().click();
  await photo.click();
  await expect(b.locator("[data-lightbox]"), "Ben: photo open").toBeVisible();
}

/** Steps through history land late, as on a phone that is busy or was just picked up again. */
async function slowHistory(page: Page) {
  await page.addInitScript(() => {
    const stepNow = history.go.bind(history);
    history.go = (delta) => void setTimeout(() => stepNow(delta), 1500);
  });
}

test("Ada deletes the album while Ben has its photo open: he lands on Your albums, and Back leads to Albums", async ({
  instancePages,
}) => {
  test.setTimeout(240_000);
  const [a, b] = instancePages;
  if (!a || !b) throw new Error("two instance pages are needed");
  await slowHistory(b);
  await benOpensPhoto({ a, b, album: "Gone Lake", file: "gone-lake.png", colour: 94 });

  await a.getByRole("button", { name: words("album.more_options") }).click();
  await a.getByRole("menuitem", { name: words("album.delete_album") }).click();
  await a.getByRole("button", { name: words("album.delete_album"), exact: true }).click();

  // 60 s: Ben's phone hears of the delete.
  await expect(b.locator("[data-lightbox]"), "deleted · Ben: photo closed").toHaveCount(0, {
    timeout: 60_000,
  });
  // The late step has landed after this: a page it undoes would show the album again.
  await b.waitForTimeout(3000);
  await expect(b, "deleted · Ben: Your albums").toHaveURL(/\/sharing$/);
  await b.goBack();
  await expect(b, "Back · Ben: Albums").toHaveURL(/\/albums$/);
});
