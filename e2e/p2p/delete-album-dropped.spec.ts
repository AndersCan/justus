/**
 * Two real bare instances: Ben's phone is off when Ada deletes the album, and her record lists him until his phone drops it.
 * A second test checks the Delete sheet right after Ben's connection closes.
 */
import type { Page } from "@playwright/test";
import { expect, test } from "../hub/fixtures.ts";
import type { HubInstance } from "../hub/registry-reader.ts";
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
} from "./steps.ts";

const ALBUM = "Drop Lake";

test.afterEach(() => resumeAll());

interface HubFolder {
  id: string;
  shareKey: string;
  selfDrive: { key: string };
}

interface HubGone {
  shareKey: string;
  kind: string;
  toDrop?: string[];
}

interface HubState {
  swarmKey?: string;
  folders: HubFolder[];
  gone: HubGone[];
  connections: { noiseKey?: string }[];
}

function isHubState(value: unknown): value is HubState {
  return (
    typeof value === "object" &&
    value !== null &&
    "swarmKey" in value &&
    (value.swarmKey === null || typeof value.swarmKey === "string") &&
    "folders" in value &&
    Array.isArray(value.folders) &&
    "gone" in value &&
    Array.isArray(value.gone) &&
    "connections" in value &&
    Array.isArray(value.connections)
  );
}

async function stateOf(page: Page, instance: HubInstance): Promise<HubState> {
  const response = await page.context().request.get(new URL("/__state", instance.url).href);
  const body: unknown = await response.json();
  if (!isHubState(body)) {
    throw new Error(`${instance.id} /__state has no swarm, folders, gone or connections`);
  }
  return body;
}

interface BenJoins {
  a: Page;
  b: Page;
  album: string;
  file: string;
  colour: number;
}

// Ada creates the album, Ben joins, and Ada's Members shows him connected. Returns Ben's presence line on Ada's row.
async function benJoins(options: BenJoins) {
  const { a, b, album, file, colour } = options;
  await skipIntro([a, b]);
  await setName(a, { name: "Ada" });
  await setName(b, { name: "Ben" });
  await createAlbum(a, { name: album, file, colour });
  const link = await copyInviteLink(a);
  await askToJoin(b, { link });
  // 60 s: the join request travels over the hub to Ada's phone.
  await expect(
    a.getByText(words("album.wants_to_join", { folderName: album })),
    "join · Ada: request",
  ).toBeVisible({
    timeout: 60_000,
  });
  await a.getByRole("button", { name: words("album.accept_as_collaborator"), exact: true }).click();
  // 60 s: the album syncs to Ben's phone after Ada accepts.
  await expect(b, "join · Ben: album opens").toHaveURL(/\/albums\/[^/]+$/, { timeout: 60_000 });
  await expect(
    b.getByRole("button", { name: words("gallery.view", { name: file }) }),
    "join · Ben: photo",
  ).toBeVisible({ timeout: 60_000 });
  // 60 s: Ben's row has a presence line only while his phone is not connected; connected means Ada's phone has verified him.
  const members = a.locator("section", {
    has: a.getByRole("heading", { name: words("album.members"), exact: true }),
  });
  const benPresence = members
    .locator("[data-member-key]", { hasText: "Ben" })
    .locator("[data-member-presence]");
  await expect(benPresence, "join · Ada's Members: Ben's row is connected").toHaveCount(0, {
    timeout: 60_000,
  });
  return { benPresence };
}

// Opens Ada's Delete sheet, reads its text, then keeps the album.
async function deleteSheetText(a: Page) {
  await a.getByRole("button", { name: words("album.more_options") }).click();
  await a.getByRole("menuitem", { name: words("album.delete_album") }).click();
  const text = await a.locator('wa-dialog[open] [id^="confirm-detail"]').innerText();
  await a.getByRole("button", { name: words("confirm.keep"), exact: true }).click();
  await expect(a.locator("wa-dialog[open]")).toHaveCount(0);
  return text.replace(/\s+/g, " ").trim();
}

interface SheetDetailOptions {
  now: string;
  later: string;
}

/** The whole Delete sheet detail for one photo, with the given "now" and "later" sentences. */
function sheetDetail(options: SheetDetailOptions) {
  return words("album.the_album_and_its_including", {
    count: words("count.photos", { photos: 1 }),
    ...options,
  })
    .replace(/\s+/g, " ")
    .trim();
}

// LIMITATION(#1418): the Admin's clear of the deleted album drops tree nodes Ben's phone needs to read the note, at some block counts.
test.fixme("Ben's phone is off when Ada deletes the album: her record lists Ben, then clears when his phone drops it", async ({
  instancePages,
  instances,
}) => {
  test.setTimeout(600_000);
  const [a, b] = instancePages;
  if (!a || !b) throw new Error("two instance pages are needed");
  const { benPresence } = await benJoins({ a, b, album: ALBUM, file: "drop-lake.png", colour: 93 });

  const benFolderId = new URL(b.url()).pathname.split("/").filter(Boolean)[1];
  const benFolder = (await stateOf(b, instances[1])).folders.find((f) => f.id === benFolderId);
  if (!benFolder) throw new Error("Ben's folder is not in his state");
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
    const goneBefore = await goneOnAda();
    if (!goneBefore) throw new Error("Ada's record has no entry for the album");
    expect(goneBefore.kind).toBe("deletedForEveryone");
    await expect(stillToDrop, "Ben off · Ada's Albums: Ben's phone still has it").toBeVisible();
  } finally {
    resumeBen();
  }
  await restartPhone(b, { instance: instances[1] });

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
  const goneAfter = await goneOnAda();
  if (!goneAfter) throw new Error("Ada's record has no entry for the album");
  expect(goneAfter.kind).toBe("deletedForEveryone");
});

test("Ben's phone just closed: Ada's Delete sheet says he loses the album the next time his phone connects", async ({
  instancePages,
  instances,
}) => {
  test.setTimeout(300_000);
  const [a, b] = instancePages;
  if (!a || !b) throw new Error("two instance pages are needed");
  await benJoins({ a, b, album: "Shut Pond", file: "shut-pond.png", colour: 95 });
  const benSwarm = (await stateOf(b, instances[1])).swarmKey;
  expect(await deleteSheetText(a)).toEqual(
    sheetDetail({ now: words("album.lose_it_now", { list: "Ben", n: 1 }), later: "" }),
  );

  const resumeBen = await pausePhone(instances[1]);
  try {
    // 90 s: the hub stops Ben's phone; Ada's connection to it closes when the transport times out (17-18 s measured).
    await expect
      .poll(
        async () =>
          (await stateOf(a, instances[0])).connections.filter((c) => c.noiseKey === benSwarm)
            .length,
        {
          message: "just closed · Ada's phone lost Ben's connection",
          timeout: 90_000,
          intervals: [250],
        },
      )
      .toBe(0);
    // 10 s absorbs the status push (0.4-0.5 s measured). The 30 s rule keeps Ben's row connected for 30 s after the close, so the old rule says "now" for the whole budget.
    await expect
      .poll(() => deleteSheetText(a), {
        message: "just closed · Ada's sheet: Ben loses it the next time",
        timeout: 10_000,
        intervals: [500],
      })
      .toEqual(
        sheetDetail({
          now: "",
          later: words("album.lose_it_when_they_connect", { list: "Ben", n: 1 }),
        }),
      );
  } finally {
    resumeBen();
  }
});
