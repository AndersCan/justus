/**
 * Two real bare instances: Ben, let in to look, asks to add photos. Ada taps Not now, so Ben reads
 * that his ask is put away and asks again, and Ada's one card is back. Run: pnpm test:e2e-p2p -g "not now"
 */
// @ts-nocheck: the hub fixtures are untyped .mjs
import {
  askToJoin,
  copyInviteLink,
  createAlbum,
  resumeAll,
  setName,
  skipIntro,
  words,
} from "./steps";
import { expect, test } from "../hub/fixtures.mjs";

const ADA_FILE = "ask-not-now-ada.png";

/** The text of a copy id filled with either name: join-flow's friend test may leave Ben's phone saved as "Sam" on Ada's phone. */
function benOrSam(id) {
  const ben = words(id, { name: "Ben" });
  const sam = words(id, { name: "Sam" });
  return new RegExp(`(${ben}|${sam})`);
}

test("not now: Ada puts Ben's ask away, he asks again, her card is back", async ({
  instancePages,
}, testInfo) => {
  test.setTimeout(420_000);
  const [a, b] = instancePages;
  const stamp = Date.now().toString(36);
  const album = `Not now ${stamp}`;
  try {
    await skipIntro([a, b]);
    await setName(a, "Ada");
    await setName(b, "Ben");
    await createAlbum(a, album, ADA_FILE, 47);
    const link = await copyInviteLink(a);
    await askToJoin(b, link, album);
    // 60 s: the join request travels over the hub to Ada's phone.
    await expect(a.getByText(`wants to join “${album}”`)).toBeVisible({ timeout: 60_000 });
    await a.getByRole("button", { name: "Accept, can only look", exact: true }).click();
    await a.getByRole("link", { name: "See photos in this album" }).click();
    // 60 s: the album syncs to Ben after Ada accepts.
    await expect(b).toHaveURL(/\/albums\/[^/]+$/, { timeout: 60_000 });

    const ask = b.getByRole("button", {
      name: words("gallery.ask_admin_to_let_add", { who: "Ada" }),
      exact: true,
    });
    // 60 s: Ben's Viewer line names Ada once her phone has told his.
    await expect(
      b.getByText(words("gallery.you_re_a_viewer_you", { who: "Ada" }), { exact: true }),
    ).toBeVisible({ timeout: 60_000 });
    await ask.click();
    await expect(b.locator("[data-asked-to-add]")).toHaveText(
      words("gallery.asked_admin", { who: "Ada" }),
      { timeout: 20_000 },
    );

    // 90 s: Ben's ask reaches Ada's phone and her album page shows one card for it.
    const card = a.locator("[data-add-ask]", { hasText: benOrSam("gallery.name_asks_to_add") });
    await expect(card).toBeVisible({ timeout: 90_000 });
    await testInfo.attach("ada-card-390.png", {
      body: await a.screenshot(),
      contentType: "image/png",
    });
    await card.locator("[data-ask-not-now]").click();
    // The toast and the card going are the two signs Ada's put-away took.
    await expect(
      a.getByRole("status").filter({ hasText: benOrSam("gallery.ask_put_away_toast") }),
    ).toBeVisible({ timeout: 20_000 });
    await expect(a.locator("[data-add-ask]")).toHaveCount(0, { timeout: 20_000 });

    // Ada's Invite & members row for Ben says he was put away, with no Not now.
    await a
      .getByRole("link", { name: /Invite & members/ })
      .first()
      .click();
    const row = a.locator("[data-member-key]", {
      has: a.locator("[data-row-ask]", { hasText: benOrSam("album.row_ask_put_away") }),
    });
    await expect(row).toBeVisible({ timeout: 20_000 });
    await expect(row.locator("[data-row-not-now]")).toHaveCount(0);
    await a.getByRole("link", { name: "See photos in this album" }).click();

    // 60 s: Ben's phone reads Ada's note and shows his ask as put away, with Ask Ada again.
    const putAway = b.locator("[data-ask-put-away]");
    await expect(putAway).toHaveText(words("gallery.ask_put_away"), { timeout: 60_000 });
    const askAgain = b.getByRole("button", {
      name: words("gallery.ask_admin_again", { who: "Ada" }),
      exact: true,
    });
    await expect(askAgain).toBeVisible();
    await testInfo.attach("ben-put-away-390.png", {
      body: await b.screenshot(),
      contentType: "image/png",
    });
    await askAgain.click();
    await expect(b.locator("[data-asked-to-add]")).toHaveText(
      words("gallery.asked_admin", { who: "Ada" }),
      { timeout: 20_000 },
    );
    await expect(putAway).toHaveCount(0);

    // 60 s: Ada's phone reads the fresh ask, and her card is back: one card, not a pile.
    await expect(a.locator("[data-add-ask]")).toHaveCount(1, { timeout: 60_000 });
    await expect(
      a.locator("[data-add-ask]", { hasText: benOrSam("gallery.name_asks_to_add") }),
    ).toBeVisible();
  } finally {
    resumeAll();
  }
});
