/**
 * Two real bare instances: Ben, let in to look, asks to add photos and videos while Ada's phone is stopped.
 * Once it runs again she lets him with one tap and his photo reaches her. She stops him adding,
 * he asks again, her card returns. Run: pnpm test:e2e-p2p -g "ask to add"
 */
import { openPersonSheet } from "../person-sheet.js";
import { copyText } from "../copy.js";
import {
  askToJoin,
  copyInviteLink,
  createAlbum,
  pausePhone,
  resumeAll,
  setName,
  skipIntro,
  words,
} from "./steps.ts";
import { expect, test } from "../hub/fixtures.ts";
import { pngOf, runColour } from "../add-photos.js";

const ADA_FILE = "ask-to-add-ada.png";
const BEN_FILE = "ask-to-add-ben.png";

/** The text of a copy id filled with either name: join-flow's friend test may leave Ben's phone saved as "Sam" on Ada's phone. */
function benOrSam(id: string) {
  const ben = words(id, { name: "Ben" });
  const sam = words(id, { name: "Sam" });
  return new RegExp(`(${ben}|${sam})`);
}

test("ask to add: Ben asks while Ada's phone is stopped, Ada lets him, his photo reaches her", async ({
  instancePages,
  instances,
}) => {
  test.setTimeout(480_000);
  const [a, b] = instancePages;
  const stamp = Date.now().toString(36);
  const album = `Ask to add ${stamp}`;
  try {
    await skipIntro([a, b]);
    await setName(a, { name: "Ada" });
    await setName(b, { name: "Ben" });
    await createAlbum(a, { name: album, file: ADA_FILE, colour: 53 });
    const link = await copyInviteLink(a);
    await askToJoin(b, { link });
    // 60 s: the join request travels over the hub to Ada's phone.
    await expect(a.getByText(copyText("album.wants_to_join", { folderName: album }))).toBeVisible({
      timeout: 60_000,
    });
    await a.getByRole("button", { name: copyText("album.accept_as_viewer"), exact: true }).click();
    await a
      .getByRole("link", { name: copyText("album.see_photos_in_this_album") })
      .first()
      .click();
    // 60 s: the album syncs to Ben after Ada accepts.
    await expect(b).toHaveURL(/\/albums\/[^/]+$/, { timeout: 60_000 });

    const ask = b.getByRole("button", {
      name: words("gallery.ask_admin_to_let_add", { who: "Ada" }),
      exact: true,
    });
    const askedLine = b.locator("[data-asked-to-add]");
    // 60 s: Ben's Viewer line names Ada once her phone has told his.
    await expect(
      b.getByText(words("gallery.you_re_a_viewer_you", { who: "Ada" }), { exact: true }),
    ).toBeVisible({ timeout: 60_000 });
    await expect(ask).toBeVisible();
    await expect(b.locator("input[type=file]"), "a Viewer has no add row").toHaveCount(0);

    const adaConnected = b.getByText(words("gallery.connected_now", { connected: 1 }));
    // 60 s: Ben's phone shows Ada connected before she goes off; without this the off-wait below can pass at once.
    await expect(adaConnected, "Ada on · Ben's phone: connected").toBeVisible({ timeout: 60_000 });
    const resumeAda = await pausePhone(instances[0]);
    // 90 s: Ben's phone drops a gone peer when its connection times out; until then Ada's phone is only slow, not off.
    await expect(adaConnected, "Ada off · Ben's phone: still connected").toHaveCount(0, {
      timeout: 90_000,
    });
    await ask.click();
    await expect(askedLine).toHaveText(words("gallery.asked_admin", { who: "Ada" }), {
      timeout: 20_000,
    });
    await expect(ask).toHaveCount(0);
    resumeAda();

    const askText = benOrSam("gallery.name_asks_to_add");
    const card = a.locator("[data-add-ask]", { hasText: askText });
    // 90 s: Ben's phone reaches Ada's again and her phone reads the ask from his.
    await expect(card).toBeVisible({ timeout: 90_000 });
    await card.locator("[data-let-add]").click();
    const letText = benOrSam("album.can_add_photos_now");
    await expect(a.locator(".justus-toast", { hasText: letText })).toBeVisible({ timeout: 20_000 });
    await expect(a.locator("[data-add-ask]")).toHaveCount(0, { timeout: 20_000 });

    // 60 s: Ben's new role crosses the hub to his phone.
    await expect(
      b.locator(".justus-toast", {
        hasText: words("role_toast.made_you_a_collaborator", { name: "Ada", album }),
      }),
    ).toBeVisible({ timeout: 60_000 });
    await expect(b.locator("input[type=file]")).toBeAttached({ timeout: 20_000 });
    await expect(askedLine).toHaveCount(0);
    await b.setInputFiles("input[type=file]", {
      name: BEN_FILE,
      mimeType: "image/png",
      buffer: pngOf(...runColour(29)),
    });

    const benName = words("gallery.view_added_by", { name: BEN_FILE, adder: "Ben" });
    const samName = words("gallery.view_added_by", { name: BEN_FILE, adder: "Sam" });
    const byBen = a.getByRole("button", { name: benName, exact: true });
    const bySam = a.getByRole("button", { name: samName, exact: true });
    // 60 s: Ben's photo crosses the hub to Ada's phone.
    await expect(byBen.or(bySam).locator("img")).toBeAttached({ timeout: 60_000 });

    // Ada stops Ben adding photos: he can ask again, and her card comes back.
    await a
      .getByRole("link", { name: /People/ })
      .first()
      .click();
    const benRow = a.getByRole("listitem").filter({ hasText: /Ben|Sam/ });
    const sheet = await openPersonSheet(benRow);
    await sheet.getByRole("switch", { name: words("member.role_collaborator") }).click();
    await a.getByRole("button", { name: words("album.make_viewer"), exact: true }).click();
    // 60 s: Ben's new role crosses the hub to his phone.
    await expect(ask).toBeVisible({ timeout: 60_000 });
    await expect(askedLine).toHaveCount(0);
    await a
      .getByRole("link", { name: copyText("album.see_photos_in_this_album") })
      .first()
      .click();
    await expect(byBen.or(bySam)).toBeVisible();
    await expect(a.locator("[data-add-ask]"), "the answered ask stays gone").toHaveCount(0);
    await ask.click();
    await expect(askedLine).toHaveText(words("gallery.asked_admin", { who: "Ada" }), {
      timeout: 20_000,
    });
    // 60 s: Ada's phone reads the second ask from Ben's.
    await expect(card).toBeVisible({ timeout: 60_000 });
  } finally {
    resumeAll();
  }
});
