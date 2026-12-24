/**
 * Three real bare instances: Ben's phone is off while Ada lets Cy into the album; when it is back, Ben's album page says Cy joined in place of his own "You're now in" line until he taps Dismiss, and has Cy's photos. Kept in its own file so join-flow's first-run test finds the third phone untouched.
 */
import type { Page } from "@playwright/test";
import { copyText } from "../copy.js";
import { expect, test } from "../hub/fixtures.ts";
import { pngOf, runColour } from "../add-photos.js";
import {
  openDetails,
  closeDetails,
  askToJoin,
  copyInviteLink,
  closePhoto,
  createAlbum,
  pausePhone,
  resumeAll,
  setName,
  skipIntro,
  words,
} from "./steps.ts";

const ALBUM = "Summer joined";
const ALL_ALBUM = "Summer on All";
const FILE = "joined-ada.png";

interface LetInOptions {
  joiner: Page;
  button: string;
  album?: string;
}

async function letIn(a: Page, options: LetInOptions) {
  const { joiner, button } = options;
  const album = options.album ?? ALBUM;
  const link = await copyInviteLink(a);
  await askToJoin(joiner, { link });
  // 60 s: the join request travels over the hub to Ada's phone.
  await expect(a.getByText(copyText("album.wants_to_join", { folderName: album }))).toBeVisible({
    timeout: 60_000,
  });
  await a.getByRole("button", { name: button, exact: true }).click();
  await a
    .getByRole("link", { name: copyText("album.see_photos_in_this_album") })
    .first()
    .click();
  // 60 s: the album syncs to the joiner after Ada accepts.
  await expect(joiner).toHaveURL(/\/albums\/[^/]+$/, { timeout: 60_000 });
}

test("Ben gets Cy's photos and reads that Cy joined Summer in place of his own line, after his phone was off", async ({
  instancePages,
  instances,
}) => {
  test.setTimeout(330_000);
  const [a, b, c] = instancePages;
  await skipIntro([a, b, c]);
  await setName(a, { name: "Ada" });
  await setName(b, { name: "Ben" });
  await setName(c, { name: "Cy" });
  await createAlbum(a, { name: ALBUM, file: FILE, colour: 83 });
  await letIn(a, { joiner: b, button: copyText("album.accept_as_collaborator") });
  const nowIn = b.getByText(words("notices.now_in_album", { albumName: ALBUM }));
  await expect(nowIn).toBeVisible({ timeout: 60_000 });
  const benConnected = a.getByText(words("gallery.connected_now", { connected: 1 }));
  // 60 s: Ada's phone shows Ben connected before he goes off; without this the off-wait below can pass at once.
  await expect(benConnected, "Ben on · Ada's phone: connected").toBeVisible({ timeout: 60_000 });
  // Ada's phone must know what Ben holds before he goes; until his report arrives it lists him as unsure and shows no "wait" line.
  await a.getByRole("button", { name: words("gallery.view", { name: FILE }) }).click();
  // 60 s: Ben's report reaches Ada's phone; the line names him, or says only her phone has the photo in full. Until then it says others haven't said.
  const onlyAda = words("holders.only_on_your_phone");
  const knows = await openDetails(a);
  await expect(
    knows.locator(".justus-holders-text"),
    "Ada's phone: knows what Ben holds of the first photo",
  ).toHaveText(new RegExp(`Ben's|^\\s*${onlyAda}\\s*$`), { timeout: 60_000 });
  await closeDetails(a);
  await closePhoto(a);
  try {
    const resumeBen = await pausePhone(instances[1]);
    // 90 s: Ada's phone drops a gone peer when its connection times out; until then Ben's phone is only slow, not off.
    await expect(benConnected, "Ben off · Ada's phone: still connected").toHaveCount(0, {
      timeout: 90_000,
    });
    await letIn(a, { joiner: c, button: copyText("album.accept_as_collaborator") });
    const files = [0, 1].map((i) => `cy-beach-${i + 1}.png`);
    await c.setInputFiles(
      "input[type=file]",
      files.map((name, i) => ({
        name,
        mimeType: "image/png",
        buffer: pngOf(...runColour(84 + i)),
      })),
    );
    for (const name of files) {
      function tile(page: Page) {
        return page.getByRole("button", { name: words("gallery.view", { name }) }).locator("img");
      }
      // 20 s: two adds and their listing on Cy's phone.
      await expect(tile(c)).toBeAttached({ timeout: 20_000 });
      // 60 s: the photos travel from Cy's phone to Ada's.
      await expect(tile(a)).toBeAttached({ timeout: 60_000 });
    }
    const waits = a.locator('[data-copy-id^="gallery.photos_wait"]');
    // 60 s: Ada's phone lists Cy's photos as waiting; without this the later count of 0 proves nothing.
    await expect(
      a.locator('[data-copy-id="gallery.photos_wait_for_one"]'),
      "Ada's line while Ben is paused",
    ).toHaveText(words("gallery.photos_wait_for_one", { count: 2, name: "Ben" }), {
      timeout: 60_000,
    });
    resumeBen();
    for (const name of files) {
      // 90 s: Ben's phone hears of Cy from Ada's lists, then opens Cy's photos.
      await expect(
        b.getByRole("button", { name: words("gallery.view", { name }) }).locator("img"),
      ).toBeAttached({
        timeout: 90_000,
      });
    }
    // 60 s: Ada's line goes once Ben holds the photos.
    await expect(waits).toHaveCount(0, { timeout: 60_000 });
    const line = b
      .getByRole("status")
      .filter({ hasText: words("notices.joined_this_album", { name: "Cy" }) });
    // 90 s: Ben's phone catches up with Ada's record once it is back.
    await expect(line).toBeVisible({ timeout: 90_000 });
    await expect(nowIn).toHaveCount(0);
    await b
      .getByRole("button", { name: words("albums.dismiss_notice_about", { name: ALBUM }) })
      .click();
    await expect(line).toHaveCount(0);
  } finally {
    resumeAll();
  }
});

test("Dee reads that Cy joined Summer on Photos > All, and Dismiss there clears the album page too", async ({
  instancePages,
}) => {
  test.setTimeout(240_000);
  const [a, d, c] = instancePages;
  await skipIntro([a, d, c]);
  await setName(a, { name: "Ada" });
  await setName(d, { name: "Dee" });
  await setName(c, { name: "Cy" });
  await createAlbum(a, { name: ALL_ALBUM, file: "joined-all-ada.png", colour: 91 });
  await letIn(a, { joiner: d, button: copyText("album.accept_as_viewer"), album: ALL_ALBUM });
  const albumPage = new URL(d.url()).pathname;
  function onAll(page: Page) {
    return page.getByRole("status").filter({
      hasText: words("notices.joined_album_named", { name: "Cy", albumName: ALL_ALBUM }),
    });
  }
  await d.goto("/");
  await letIn(a, { joiner: c, button: copyText("album.accept_as_collaborator"), album: ALL_ALBUM });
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
