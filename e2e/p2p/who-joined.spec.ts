/**
 * Three real bare instances: Ben's phone is off while Ada lets Cy into the album, and when it
 * is back Ben's album page says Cy joined, in place of his own "You're now in" line, until he
 * taps Dismiss, and has Cy's photos. Kept in its own file, after viewer-holders: join-flow's first-run test needs the
 * third phone untouched.
 *
 *   pnpm test:e2e-p2p -g "Ben gets Cy's photos"
 */
// @ts-nocheck: the hub fixtures are untyped .mjs
import { copyText } from "../copy.js";
import { expect, test } from "../hub/fixtures.mjs";
import { pngOf, runColour } from "../add-photos.js";
import {
  askToJoin,
  copyInviteLink,
  closePhoto,
  createAlbum,
  pausePhone,
  resumeAll,
  setName,
  skipIntro,
  words,
} from "./steps";

const ALBUM = "Summer joined";
const ALL_ALBUM = "Summer on All";
const FILE = "joined-ada.png";

async function letIn(a, joiner, button, album = ALBUM) {
  const link = await copyInviteLink(a);
  await askToJoin(joiner, link, album);
  // 60 s: the join request travels over the hub to Ada's phone.
  await expect(a.getByText(copyText("album.wants_to_join", { folderName: album }))).toBeVisible({
    timeout: 60_000,
  });
  await a.getByRole("button", { name: button, exact: true }).click();
  await a.getByRole("link", { name: copyText("album.see_photos_in_this_album") }).click();
  // 60 s: the album syncs to the joiner after Ada accepts.
  await expect(joiner).toHaveURL(/\/albums\/[^/]+$/, { timeout: 60_000 });
}

test("Dee reads that Cy joined Summer on Photos > All, and Dismiss there clears the album page too", async ({
  instancePages,
}) => {
  test.setTimeout(240_000);
  const [a, d, c] = instancePages;
  await skipIntro([a, d, c]);
  await setName(a, "Ada");
  await setName(d, "Dee");
  await setName(c, "Cy");
  await createAlbum(a, ALL_ALBUM, "joined-all-ada.png", 91);
  await letIn(a, d, copyText("album.accept_as_viewer"), ALL_ALBUM);
  const albumPage = new URL(d.url()).pathname;
  const onAll = (page) =>
    page.getByRole("status").filter({
      hasText: words("notices.joined_album_named", { name: "Cy", albumName: ALL_ALBUM }),
    });
  await d.goto("/");
  await letIn(a, c, copyText("album.accept_as_collaborator"), ALL_ALBUM);
  // 90 s: Dee's phone hears of Cy from Ada's lists; nothing but All is open on it.
  await expect(onAll(d)).toBeVisible({ timeout: 90_000 });
  const dismiss = d.getByRole("button", {
    name: words("albums.dismiss_notice_about", { name: ALL_ALBUM }),
  });
  await dismiss.click();
  await expect(onAll(d)).toHaveCount(0);
  await d.goto(albumPage);
  await expect(d.getByRole("heading", { name: ALL_ALBUM })).toBeVisible();
  await expect(
    d.getByRole("status").filter({ hasText: words("notices.joined_this_album", { name: "Cy" }) }),
  ).toHaveCount(0);
});
