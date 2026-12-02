/**
 * Two real bare instances: Ben's phone is off when Ada deletes the album, her phone's record lists him, and
 * when his phone starts the album leaves it and Ada's list clears.
 *
 *   JUSTUS_HUB_BASE_PORT=9922 JUSTUS_HUB_DHT_PORT=49922 pnpm test:e2e-p2p e2e/p2p/delete-album-dropped.spec.ts
 */
// @ts-nocheck: the hub fixtures are untyped .mjs
import { expect, test } from "../hub/fixtures.mjs";
import {
  askToJoin,
  copyInviteLink,
  createAlbum,
  pausePhone,
  restartPhone,
  resumeAll,
  setName,
  skipIntro,
  words,
} from "./steps";

const ALBUM = "Drop Lake";

test.afterEach(() => resumeAll());

async function stateOf(page, instance) {
  const res = await page.context().request.get(new URL("/__state", instance.url).href);
  return res.json();
}

test("Ben's phone is off when Ada deletes the album: her record lists Ben, then clears when his phone drops it", async ({
  instancePages,
  instances,
}) => {
  test.setTimeout(600_000);
  const [a, b] = instancePages;
  await skipIntro([a, b]);
  await setName(a, "Ada");
  await setName(b, "Ben");
  await createAlbum(a, ALBUM, "drop-lake.png", 93);
  const link = await copyInviteLink(a);
  await askToJoin(b, link, ALBUM);
  // 60 s: the join request travels over the hub to Ada's phone.
  await expect(
    a.getByText(words("album.wants_to_join", { folderName: ALBUM })),
    "join · Ada: request",
  ).toBeVisible({
    timeout: 60_000,
  });
  await a.getByRole("button", { name: words("album.accept_as_collaborator"), exact: true }).click();
  // 60 s: the album syncs to Ben's phone after Ada accepts.
  await expect(b, "join · Ben: album opens").toHaveURL(/\/albums\/[^/]+$/, { timeout: 60_000 });
  await expect(
    b.getByRole("button", { name: words("gallery.view", { name: "drop-lake.png" }) }),
    "join · Ben: photo",
  ).toBeVisible({ timeout: 60_000 });
  // 60 s: Ben's row has a presence line only while his phone is not connected; connected means Ada's phone has verified him.
  const members = a.locator("section", {
    has: a.getByRole("heading", { name: words("album.members") }),
  });
  const benPresence = members
    .locator("[data-member-key]", { hasText: "Ben" })
    .locator("[data-member-presence]");
  await expect(benPresence, "join · Ada's Members: Ben's row is connected").toHaveCount(0, {
    timeout: 60_000,
  });

  const benFolderId = new URL(b.url()).pathname.split("/").filter(Boolean)[1];
  const benFolder = (await stateOf(b, instances[1])).folders.find((f) => f.id === benFolderId);
  const benKey = benFolder.selfDrive.key;
  const shareKey = benFolder.shareKey;
  const goneOnAda = async () =>
    (await stateOf(a, instances[0])).gone.find((g) => g.shareKey === shareKey);

  const stillToDrop = a.getByText(
    words("notices.still_to_drop", { list: "Ben's", n: 1, name: ALBUM }),
  );
  const resumeBen = await pausePhone(instances[1]);
  try {
    // 90 s: Ada's phone drops a gone peer when its connection times out; until then Ben's phone is only slow, not off.
    await expect(benPresence, "Ben off · Ada's Members: Ben's row").toHaveCount(1, {
      timeout: 90_000,
    });
    await a.getByRole("button", { name: words("album.more_options") }).click();
    await a.getByRole("menuitem", { name: words("album.delete_album") }).click();
    await a.getByRole("button", { name: words("album.delete_album"), exact: true }).click();
    // 60 s: the delete runs on Ada's phone, which keeps the phones that still have the album.
    await expect
      .poll(async () => (await goneOnAda())?.toDrop, {
        message: "Ben off · Ada's record lists Ben",
        timeout: 60_000,
      })
      .toEqual([benKey]);
    expect((await goneOnAda()).kind).toBe("deletedForEveryone");
    await expect(stillToDrop, "Ben off · Ada's Albums: Ben's phone still has it").toBeVisible();
  } finally {
    resumeBen();
  }
  await restartPhone(b, instances[1]);

  // 120 s: Ben's phone finds Ada's, reads the delete note and drops the album.
  await expect
    .poll(
      async () => (await stateOf(b, instances[1])).folders.some((f) => f.shareKey === shareKey),
      { message: "Ben back · Ben's phone dropped the album", timeout: 120_000 },
    )
    .toBe(false);
  // 120 s: Ben's phone tells Ada's, and the line leaves her open page by itself.
  await expect(stillToDrop, "Ben back · Ada's Albums: the line is gone").toHaveCount(0, {
    timeout: 120_000,
  });
  // 120 s: Ben's phone tells Ada's, which takes him off the list.
  await expect
    .poll(async () => (await goneOnAda())?.toDrop, {
      message: "Ben back · Ada's list clears",
      timeout: 120_000,
    })
    .toBeUndefined();
  expect((await goneOnAda()).kind).toBe("deletedForEveryone");
});
