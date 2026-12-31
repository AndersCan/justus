/**
 * Two real bare instances: Ada's Peers page draws Ben as connected, says where it broke once Justus is closed on his
 * phone, and draws him as connected again by itself when he opens it.
 *
 *   pnpm test:e2e-p2p e2e/p2p/peers-tab.spec.ts
 */
import { expect, test } from "../hub/fixtures.ts";
import {
  askToJoin,
  copyInviteLink,
  createAlbum,
  setName,
  skipIntro,
  startAllPhones,
  startPhone,
  stopPhone,
  words,
} from "./steps.ts";

const ALBUM = "Peers Hill";

test.afterEach(() => startAllPhones());

test("Ada sees Ben connected, then why he is not, then connected again", async ({
  instancePages,
  instances,
}) => {
  test.setTimeout(420_000);
  const [a, b] = instancePages;
  const ben = instances[1];
  if (!a || !b || !ben) throw new Error("two instance pages are needed");
  await skipIntro([a, b]);
  await setName(a, { name: "Ada" });
  await setName(b, { name: "Ben" });
  await createAlbum(a, { name: ALBUM, file: "peers-hill.png", colour: 52 });
  await askToJoin(b, { link: await copyInviteLink(a) });
  const accept = a.getByRole("button", {
    name: words("album.accept_as_collaborator"),
    exact: true,
  });
  await expect(accept, "Ben asks").toBeVisible({ timeout: 60_000 });
  await accept.click();
  await expect(b, "Ben joined the album").toHaveURL(/\/albums\/[^/]+$/, { timeout: 60_000 });

  await a.locator("[data-tab-bar], [data-side-rail]").getByText(words("app.peers")).first().click();
  await expect(a).toHaveURL(/\/peers$/);
  const row = a.locator("[data-peers-page] li").filter({ hasText: "Ben" });
  await expect(row, "Ben is on the page once").toHaveCount(1, { timeout: 30_000 });
  // Scoped to Ben's id: another connected phone (one that shares an album with Ada from an earlier spec) has its own face.
  const benId = await row.getAttribute("data-peer");
  const face = a.locator(`svg [data-peer="${benId}"][data-state="connected"]`);
  await expect(face, "a line to Ben").toHaveCount(1, { timeout: 60_000 });
  await expect(a.locator(".peer-dot").first(), "the network is drawn").toBeAttached();

  await stopPhone(ben);
  // Only the list is asserted: a phone that is not found, or does not answer, is not in the drawing.
  const stuckWords = row
    .getByText(words("peers.not_found"), { exact: true })
    .or(row.getByText(words("peers.no_answer"), { exact: true }));
  await expect(stuckWords, "the list says Ben is stuck").toBeVisible({ timeout: 150_000 });
  await row.getByRole("button").click();
  const sheet = a.locator("dialog[open]");
  await expect(sheet.locator("[data-broke]")).toHaveText(
    words("peers.their_side", { name: "Ben" }),
  );
  await expect(sheet).toContainText(words("peers.open_justus_help", { name: "Ben" }));
  await sheet.getByRole("button", { name: words("invite.close"), exact: true }).click();
  await expect(sheet).toHaveCount(0);

  await startPhone(ben);
  await expect(face, "Ben is back by himself").toHaveCount(1, { timeout: 180_000 });
});
