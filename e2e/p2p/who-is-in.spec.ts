/**
 * Test 1, three real bare instances: Ada has Ben saved as a friend and Cara in her Trip album. Ada's
 * Add a friend sheet says Ben will see the names, Ben's invite reads the one-friend line with Cara, and he joins.
 * Sorts after join-flow: its first-run test needs the third phone without an album.
 *
 *   pnpm test:e2e-p2p e2e/p2p/who-is-in.spec.ts
 */
// @ts-nocheck: the hub fixtures are untyped .mjs
import { copyText } from "../copy.js";
import { expect, test } from "../hub/fixtures.mjs";
import {
  askToJoin,
  copyInviteLink,
  createAlbum,
  removeAllFriends,
  resumeAll,
  setName,
  skipIntro,
  words,
} from "./steps";

test.afterEach(() => resumeAll());

test("Ada reads what comes next once she sends the link, and the album page says who is in Summer on both phones", async ({
  instancePages,
}) => {
  test.setTimeout(150_000);
  const [a, b] = instancePages;
  const run = Date.now().toString(36);
  const summer = `Summer ${run}`;
  await skipIntro([a, b]);
  // The phone's share list: keeps what Ada sends.
  await a.addInitScript(() => {
    navigator.share = async ({ text }) => {
      (window as any).__sent = text;
    };
  });
  await removeAllFriends(a);
  await removeAllFriends(b);
  await setName(a, "Ada");
  await setName(b, "Ben");

  await createAlbum(a, summer, `summer-${run}.png`, 73);
  const albumUrl = a.url();
  const next = a.locator('[data-copy-id="gallery.alone_next_step"]');
  await expect(next, "before the send").toHaveText(words("gallery.alone_next_step"));
  await expect(a.locator("[data-who-is-in]"), "alone").toHaveCount(0);
  await a.getByRole("button", { name: words("invite.send_invite_link"), exact: true }).click();
  await expect.poll(() => a.evaluate(() => (window as any).__sent)).toContain("#i=");
  const link = (await a.evaluate(() => (window as any).__sent)).match(/https:\/\/\S+/)[0];
  await expect(next, "after the send").toBeVisible();
  await a.reload();
  await expect(next, "after a reload").toBeVisible({ timeout: 20_000 });

  await askToJoin(b, link, summer);
  await expect(a.locator("[data-request-line]"), "Ben asks").toContainText(
    words("gallery.name_wants_to_join", { name: "Ben" }),
    { timeout: 60_000 },
  );
  await a.getByRole("link", { name: new RegExp(`^${words("gallery.invite_members")}`) }).click();
  await a.getByRole("button", { name: words("album.accept_as_collaborator"), exact: true }).click();

  await expect(b, "Ben lands in Summer").toHaveURL(/\/albums\/[^/]+$/, { timeout: 60_000 });
  await a.goto(albumUrl);
  await expect(a.locator("[data-who-is-in]"), "Ada's page").toHaveText(
    copyText("albums.invite_with_one", { a: "Ben" }),
    {
      timeout: 20_000,
    },
  );
  await expect(b.locator("[data-who-is-in]"), "Ben's page").toHaveText(
    copyText("albums.invite_with_one", { a: "Ada" }),
    {
      timeout: 20_000,
    },
  );
  await expect(next, copyText("album.name_is_in", { name: "Ben" })).toHaveCount(0);
  await expect(b.locator('[data-copy-id="gallery.alone_next_step"]')).toHaveCount(0);
});
