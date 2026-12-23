/**
 * Three real bare instances: Ada makes an album, lets Ben in to look and Cy in to add photos. Cy
 * adds a photo; Ben's tiles then read who added each photo, and each tile's dot has the colour of
 * that person's row in Members.
 *
 *   pnpm test:e2e-p2p -g "who added"
 */
import type { Locator, Page } from "@playwright/test";
import { copyText } from "../copy.js";
import { pngOf, runColour } from "../add-photos.js";
import { expect, test } from "../hub/fixtures.ts";
import { askToJoin, copyInviteLink, createAlbum, setName, skipIntro, words } from "./steps.ts";

const ADA_FILE = "who-added-ada.png";
const CY_FILE = "who-added-cy.png";

interface LetInOptions {
  joiner: Page;
  album: string;
  button: string;
}

interface TileOptions {
  name: string;
  adder: string;
}

async function letIn(a: Page, options: LetInOptions) {
  const { joiner, album, button } = options;
  const link = await copyInviteLink(a);
  await askToJoin(joiner, { link });
  // 60 s: the join request travels over the hub to Ada's phone.
  await expect(a.getByText(copyText("album.wants_to_join", { folderName: album }))).toBeVisible({
    timeout: 60_000,
  });
  await a.getByRole("button", { name: button, exact: true }).click();
  await a.getByRole("link", { name: copyText("album.see_photos_in_this_album") }).click();
  // 60 s: the album syncs to the joiner after Ada accepts.
  await expect(joiner).toHaveURL(/\/albums\/[^/]+$/, { timeout: 60_000 });
}

function fill(locator: Locator) {
  return locator.evaluate((el: Element) => getComputedStyle(el).backgroundColor);
}

test("who added: Ben's tiles carry Ada's and Cy's Members colours and say who added each photo", async ({
  instancePages,
}) => {
  test.setTimeout(330_000);
  const [a, b, c] = instancePages;
  const album = `Who added ${Date.now().toString(36)}`;
  await skipIntro([a, b, c]);
  await setName(a, { name: "Ada" });
  await setName(b, { name: "Ben" });
  await setName(c, { name: "Cy" });
  await createAlbum(a, { name: album, file: ADA_FILE, colour: 41 });
  await letIn(a, { joiner: b, album, button: copyText("album.accept_as_viewer") });
  await letIn(a, { joiner: c, album, button: copyText("album.accept_as_collaborator") });

  await c.setInputFiles("input[type=file]", {
    name: CY_FILE,
    mimeType: "image/png",
    buffer: pngOf(...runColour(97)),
  });

  function tile(options: TileOptions) {
    const { name, adder } = options;
    return b.getByRole("button", {
      name: words("gallery.view_added_by", { name, adder }),
      exact: true,
    });
  }
  // 60 s: Cy's photo and his colour cross the hub to Ben's phone.
  const cyDot = tile({ name: CY_FILE, adder: "Cy" }).locator('[data-adder-dot="filled"]');
  const adaDot = tile({ name: ADA_FILE, adder: "Ada" }).locator('[data-adder-dot="filled"]');
  await expect(cyDot).toBeVisible({ timeout: 60_000 });
  await expect(adaDot).toBeVisible({ timeout: 60_000 });

  const cyTile = await fill(cyDot);
  const adaTile = await fill(adaDot);

  await b
    .getByRole("link", { name: /People/ })
    .first()
    .click();
  const members = b.locator("section", {
    has: b.getByRole("heading", { name: copyText("album.members"), exact: true }),
  });
  function row(name: string) {
    return members.locator("[data-member-key]", { hasText: name }).locator(".ui-avatar");
  }
  await expect(row("Cy")).toBeVisible({ timeout: 60_000 });
  // The list is drawn again as names and colours arrive: a row read at that moment has no colour.
  await expect
    .poll(() => fill(row("Cy")), { message: "Cy's tile dot matches his Members row" })
    .toBe(cyTile);
  await expect
    .poll(() => fill(row("Ada")), { message: "Ada's tile dot matches her Members row" })
    .toBe(adaTile);
  expect(adaTile, "Ada and Cy have different colours").not.toBe(cyTile);
});
