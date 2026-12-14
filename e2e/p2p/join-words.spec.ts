/**
 * Two phones: Ben asks to join Ada's album. His waiting dialog and row name Ada and tell him to read
 * out his three words; Ada's request card says how to check them.
 *
 *   pnpm test:e2e-p2p -g "reads Ada's name while waiting"
 */
// @ts-nocheck: this spec is not yet type-checked against the typed hub fixtures
import { expect, test } from "../hub/fixtures.ts";
import {
  askToJoin,
  copyInviteLink,
  createAlbum,
  pattern,
  removeAllFriends,
  setName,
  skipIntro,
  words,
} from "./steps";

test("B reads Ada's name while waiting, and Ada reads how to check B's three words", async ({
  instancePages,
}) => {
  test.setTimeout(150_000);
  const [a, b] = instancePages;
  await skipIntro([a, b]);
  await removeAllFriends(a);
  await setName(a, "Ada");
  await setName(b, "Ben");
  const stamp = Date.now().toString(36);
  const album = `Words ${stamp}`;
  await createAlbum(a, album, "join-words.png", 91);
  const link = await copyInviteLink(a);
  await askToJoin(b, link, album);

  const dialog = b.getByRole("dialog", {
    name: words("invite.waiting_for_to_let_you_in", { owner: "Ada" }),
  });
  await expect(
    dialog.getByText(words("invite.may_ask_you_for_these", { owner: "Ada" })),
  ).toBeVisible({
    // 60 s: Ada's phone answers over the hub with her name.
    timeout: 60_000,
  });
  const threeWords = dialog.getByText(/^[a-z]+ [a-z]+ [a-z]+$/);
  await expect(threeWords).toBeVisible({ timeout: 20_000 });
  const code = (await threeWords.innerText()).trim();

  await dialog.getByRole("button", { name: words("invite.close"), exact: true }).click();
  const row = b.getByRole("button", {
    name: `${words("albums.waiting_for_to_accept", { owner: "Ada" })}: ${album}`,
  });
  await expect(row, "Ben's row names Ada").toBeVisible();

  const card = a.locator(".ui-request-card").filter({ hasText: album });
  // 60 s: the join request travels over the hub to Ada's phone.
  await expect(card.getByText(words("album.check_code"))).toBeVisible({ timeout: 60_000 });
  await expect(card).toContainText(code);
  await expect(card.getByText(words("album.same_words_on_phone", { name: "Ben" }))).toBeVisible();

  await row.click();
  await b
    .getByRole("dialog", { name: pattern("invite.waiting_for_to_let_you_in") })
    .getByRole("button", { name: words("invite.cancel_request"), exact: true })
    .click();
  await expect(row).toHaveCount(0);
});
