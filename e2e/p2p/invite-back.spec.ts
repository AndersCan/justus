/**
 * Two real bare instances, driven through the real UI: after the Admin opens
 * People from Photos and taps Sharing, the Sharing list stays
 * on screen when the other phone adds photos.
 *
 *   pnpm test:e2e-p2p -g "Back from the invite page"
 *
 * Anna must not open /sharing before she taps Back: lit's cache would hide a
 * stale page (#234).
 */
import type { Page } from "@playwright/test";
import { openPersonSheet } from "../person-sheet.js";
import { copyText } from "../copy.js";
import { expect, test } from "../hub/fixtures.ts";
import { pngOf, runColour } from "../add-photos.js";
import { copyInviteLink, pattern, skipIntro } from "./steps.ts";

// Counts the sync pushes ("add") a page has received. Call before any goto.
function addPushes(page: Page) {
  const texts: string[] = [];
  page.on("websocket", (ws) =>
    ws.on("framereceived", (f) =>
      texts.push(
        typeof f.payload === "string" ? f.payload : Buffer.from(f.payload).toString("latin1"),
      ),
    ),
  );
  return () => texts.filter((t) => t.includes('"cause":"add"')).length;
}

interface AskToJoinOptions {
  link: string;
  _album: string;
}

async function askToJoin(b: Page, options: AskToJoinOptions) {
  const { link } = options;
  await b.goto("/join");
  await b.getByLabel(copyText("albums.invite_link")).fill(link);
  await b.getByRole("button", { name: copyText("albums.ask_to_join"), exact: true }).click();
  await expect(
    b.getByRole("dialog", { name: pattern("invite.waiting_for_to_let_you_in") }),
  ).toBeVisible({ timeout: 20_000 });
}

test("Back from the invite page shows Sharing after Ben adds photos", async ({
  instancePages,
}, testInfo) => {
  test.setTimeout(200_000);
  const run = `${testInfo.repeatEachIndex}-${testInfo.retry}`;
  const album = `Back trip ${run}`;
  const [a, b] = instancePages;
  await skipIntro([a, b]);
  const adds = addPushes(a);

  await a.goto("/albums");
  // New album while Photos has no albums, New album once it has one (repeat runs share the instance)
  await a
    .getByRole("button", {
      name: new RegExp(
        `^(${[copyText("gallery.start_an_album"), copyText("albums.new_album")].join("|")})$`,
      ),
    })
    .click();
  const sheet = a.getByRole("dialog", { name: copyText("gallery.start_an_album") });
  await sheet.getByLabel(copyText("albums.album_name")).fill(album);
  await sheet.getByRole("button", { name: copyText("albums.create_album") }).click();
  await expect(a).toHaveURL(/\/albums\/[^/]+$/, { timeout: 20_000 });

  const link = await copyInviteLink(a);
  await askToJoin(b, { link, _album: album });
  await expect(a.getByText(copyText("album.wants_to_join", { folderName: album }))).toBeVisible({
    timeout: 60_000,
  });
  await a.getByRole("button", { name: copyText("album.accept_as_viewer"), exact: true }).click();

  const members = a.locator("section", {
    has: a.getByRole("heading", { name: copyText("album.members"), exact: true }),
  });
  const row = members.locator("li", { hasText: copyText("albums.viewer") });
  await expect(row).toBeVisible({ timeout: 60_000 });
  const benSheet = await openPersonSheet(row);
  await benSheet.getByRole("switch").click();
  await expect(
    b.getByRole("button", { name: copyText("gallery.add_photos_or_videos") }),
  ).toBeVisible({
    timeout: 60_000,
  });

  await b.setInputFiles("input[type=file]", {
    name: `back-ben-1-${run}.png`,
    mimeType: "image/png",
    buffer: pngOf(...runColour(31)),
  });
  await expect.poll(adds, { timeout: 60_000 }).toBeGreaterThan(0);
  const before = adds();

  await a.getByRole("link", { name: copyText("app.sharing"), exact: true }).click();
  await expect(a).toHaveURL(/\/sharing$/);

  await b.setInputFiles("input[type=file]", {
    name: `back-ben-2-${run}.png`,
    mimeType: "image/png",
    buffer: pngOf(...runColour(37)),
  });
  await expect.poll(adds, { timeout: 60_000 }).toBeGreaterThan(before);
  // the stale page draws back after the sync reload this push starts; give it time to show (#234)
  await a.waitForTimeout(2000);

  await expect(
    a.getByRole("heading", { name: copyText("app.sharing"), exact: true }),
  ).toBeVisible();
  await expect(a.getByRole("button", { name: copyText("invite.copy_invite_link") })).toHaveCount(0);
  await expect(
    a.getByRole("link", { name: copyText("albums.invite_members_of", { name: album }) }),
  ).toBeVisible();
  await expect(a).toHaveURL(/\/sharing$/);
});
