/**
 * Three real bare instances, one story: Ada makes an album, Ben joins it, Cy asks with Ada's link,
 * Ada leaves by handing the album to Ben, and Ada's phone goes off. Ben's phone is the Admin from
 * then on: he sees the notice, accepts Cy, and Cy's phone lists Ben as the Admin and not Ada.
 * A second story has Cy already in the album as a Viewer: his page reads that Ada handed it to
 * Ben, in place of "You're now in", whether it was open at the handover or his phone was off.
 *
 * A second-and-a-half story has Ben join as a Viewer: Ada taps Hand over on his Members row, and his
 * phone is the Admin from then on.
 *
 * A third story has all three phones read every photo's holders line and every Members row before and
 * after the handover: Ada's photos stop naming her phone once the album has left it.
 *
 * A fourth story has Ada make two links, end one, and hand the album to Ben: Cy's ask through the
 * ended link reads that it was ended, and his ask through the live one reaches Ben.
 *
 * A sixth story has Ada hand her three photos to Ben with nobody having opened one: the Members row
 * of Ben says he has all three in full on his phone and on the phone of Cy; with Ada off, Cy's line names Ben.
 *
 * A fifth story has four phones: Ada hands the album to Ben, Ben hands it to Cy, and both their phones
 * go off. Cy and Dee open the photos of Ada and of Ben in full and see each other's new ones.
 *
 *   pnpm test:e2e-p2p e2e/p2p/handover.spec.ts
 */
import {
  askToJoin,
  closePhoto,
  copyInviteLink,
  createAlbum,
  pattern,
  pausePhone,
  restartPhone,
  resumeAll,
  setName,
  skipIntro,
  words,
} from "./steps.ts";
import type { Page } from "@playwright/test";
import type { HubInstance } from "../hub/registry-reader.ts";
import { expect, test } from "../hub/fixtures.ts";
import { pngOf, runColour } from "../add-photos.js";
import { copyText } from "../copy.js";

const NAMES = ["Ada", "Ben", "Cy", "Dee"];
const PHOTOS = ["handover-ada.png", "handover-ada-2.png"];

/** The shape of the hub's `/__state` JSON that this spec reads: the album folders on a phone. */
interface StateBody {
  folders: { id: string }[];
}

/** Narrows the parsed `/__state` JSON; throws nothing, so callers decide what a bad shape means. */
function isStateBody(value: unknown): value is StateBody {
  if (typeof value !== "object" || value === null) return false;
  if (!("folders" in value)) return false;
  const { folders } = value;
  return (
    Array.isArray(folders) &&
    folders.every(
      (folder: unknown) =>
        typeof folder === "object" &&
        folder !== null &&
        "id" in folder &&
        typeof folder.id === "string",
    )
  );
}

interface ExpectLoadedOptions {
  name: string;
}

async function expectLoaded(page: Page, options: ExpectLoadedOptions) {
  const img = page
    .getByRole("button", { name: copyText("gallery.view", { name: options.name }) })
    .locator("img");
  await expect(img).toBeAttached({ timeout: 60_000 });
  await expect
    .poll(
      () => img.evaluate((image) => (image instanceof HTMLImageElement ? image.naturalWidth : 0)),
      { timeout: 60_000 },
    )
    .toBeGreaterThan(0);
}
const before: string[] = [];

interface LeaveAlbumOptions {
  album: string;
  instance: HubInstance;
}

async function leaveAlbum(page: Page, options: LeaveAlbumOptions) {
  // A run that failed before Cy got in has nothing to leave. Ask the backend: a page that has not loaded shows no albums either.
  const response = await page.context().request.get(new URL("/__state", options.instance.url).href);
  const state: unknown = await response.json();
  if (!isStateBody(state)) throw new Error("/__state has no folders list");
  if (state.folders.length === 0) return;
  await page.goto("/sharing");
  await page
    .getByRole("link", { name: copyText("albums.invite_members_of", { name: options.album }) })
    .click();
  const more = page.getByRole("button", { name: copyText("album.more_options") });
  await expect(more).toBeEnabled({ timeout: 30_000 });
  await more.click();
  await page.getByRole("menuitem", { name: words("album.leave_album") }).click();
  await page.getByRole("button", { name: copyText("album.leave_2"), exact: true }).click();
  await expect(page).toHaveURL(/\/sharing$/, { timeout: 30_000 });
}

test.afterEach(() => resumeAll());

test("Ada hands the album to Ben and leaves; Ben is the Admin, accepts Cy, and Cy's people list names Ben", async ({
  instancePages,
  instances,
}) => {
  test.setTimeout(360_000);
  const [a, b, c] = instancePages;
  const album = `Handover ${Date.now().toString(36)}`;
  try {
    await skipIntro([a, b, c]);
    const firstThree = instancePages.slice(0, 3);
    for (const [index, page] of firstThree.entries()) {
      before[index] = await setName(page, { name: NAMES[index] });
    }

    await createAlbum(a, { name: album, file: "handover-ada.png", colour: 91 });
    await a.setInputFiles("input[type=file]", {
      name: "handover-ada-2.png",
      mimeType: "image/png",
      buffer: pngOf(...runColour(92)),
    });
    await expect(
      a
        .getByRole("button", { name: copyText("gallery.view", { name: "handover-ada-2.png" }) })
        .locator("img"),
    ).toBeAttached({
      timeout: 20_000,
    });
    const link = await copyInviteLink(a);
    const wants = words("album.wants_to_join", { folderName: album });

    // Ben joins as a Collaborator.
    await askToJoin(b, { link });
    // 60 s: the join request travels over the hub to Ada's phone.
    await expect(a.getByText(wants)).toBeVisible({ timeout: 60_000 });
    await a
      .getByRole("button", { name: words("album.accept_as_collaborator"), exact: true })
      .click();
    // 60 s: the album reaches Ben's phone after Ada accepts.
    await expect(b).toHaveURL(/\/albums\/[^/]+$/, { timeout: 60_000 });
    const benAlbumPath = new URL(b.url()).pathname;

    // Cy asks with the same link and waits.
    await askToJoin(c, { link });
    const cyDialog = c.getByRole("dialog", { name: pattern("invite.waiting_for_to_let_you_in") });
    // The three words show once the stored ask has them.
    await expect(cyDialog.getByText(/^[a-z]+ [a-z]+ [a-z]+$/)).toBeVisible({ timeout: 20_000 });
    const cyWords = await cyDialog.innerText();
    await c.goto("/sharing");
    await expect(
      c.getByRole("button", {
        name: `${words("albums.waiting_for_to_accept", { owner: "Ada" })}: ${album}`,
      }),
      "Cy waits for Ada",
    ).toBeVisible({ timeout: 20_000 });
    // 60 s: Cy's request travels over the hub to Ada's phone.
    await expect(a.getByText(wants).first()).toBeVisible({ timeout: 60_000 });

    // Ada hands the album to Ben. Her phone lists Ben as a Collaborator before Leave album shows.
    await a.goto("/sharing");
    await a
      .getByRole("link", { name: copyText("albums.invite_members_of", { name: album }) })
      .click();
    await expect(
      a
        .locator("li[data-member-key]")
        .filter({ hasText: "Ben" })
        .getByText(words("member.role_collaborator")),
    ).toBeVisible({ timeout: 60_000 });
    const id = new URL(a.url()).pathname.split("/").pop();
    await a.getByRole("button", { name: copyText("album.more_options") }).click();
    await a.getByRole("menuitem", { name: words("album.leave_album") }).click();
    const confirm = a.getByRole("dialog", {
      name: words("album.hand_over_title", { album, name: "Ben" }),
    });
    await expect(confirm, "Ada's confirm names Ben").toBeVisible();
    await a.getByRole("button", { name: words("album.hand_over_confirm"), exact: true }).click();

    // 90 s: Ben's phone has to take the album before it leaves Ada's. Her list is read from her
    // backend: a page that has not loaded yet shows no albums either.
    await expect
      .poll(
        async () => {
          const res = await a.context().request.get(new URL("/__state", instances[0].url).href);
          const state: unknown = await res.json();
          if (!isStateBody(state)) throw new Error("/__state has no folders list");
          return state.folders.some((folder) => folder.id === id);
        },
        { message: "the album leaves Ada's phone", timeout: 90_000, intervals: [200] },
      )
      .toBe(false);
    // Ada's open page follows without a reload: it leaves the album page, and the waiting line goes.
    await expect(a, "Ada's page leaves the album she handed on").toHaveURL(/\/sharing$/, {
      timeout: 30_000,
    });
    await expect(a.getByText(words("album.handing_over", { album, name: "Ben" }))).toHaveCount(0);
    await expect(
      a.getByRole("link", { name: copyText("albums.invite_members_of", { name: album }) }),
    ).toHaveCount(0);
    await pausePhone(instances[0]);

    // Ben reads the notice and sees Cy's request with the same three words.
    await b.goto(benAlbumPath.replace("/albums/", "/sharing/"));
    await expect(b.getByText(words("notices.made_admin", { fromName: "Ada", album }))).toBeVisible({
      timeout: 60_000,
    });
    await b.goto("/sharing");
    await b
      .getByRole("link", { name: copyText("albums.invite_members_of", { name: album }) })
      .click();
    const card = b.locator(".ui-request-card").filter({ hasText: "Cy" });
    // 60 s: Cy's request reaches Ben's phone with the album's lists.
    await expect(card.getByText(words("album.check_code"))).toBeVisible({ timeout: 60_000 });
    const code = (await card.locator(".text-lg").innerText()).trim();
    expect(cyWords, "Cy's screen shows the words on Ben's card").toContain(code);
    await expect(
      c.getByRole("button", {
        name: `${words("albums.waiting_for_to_accept", { owner: "Ben" })}: ${album}`,
      }),
      "Cy's row names Ben once Ada has left",
    ).toBeVisible({ timeout: 20_000 });
    await card
      .getByRole("button", { name: words("album.accept_as_collaborator"), exact: true })
      .click();

    // Cy gets in; the people list names Ben as the Admin and does not list Ada.
    await expect(c).toHaveURL(/\/albums\/[^/]+$/, { timeout: 60_000 });
    // Each phone gives the album its own id, so Cy's page has its own path.
    const cyAlbumPath = new URL(c.url()).pathname;
    await c.goto("/sharing");
    await c
      .getByRole("link", { name: copyText("albums.invite_members_of", { name: album }) })
      .click();
    const rows = c.locator("li[data-member-key]");
    await expect(
      rows
        .filter({ hasText: "Ben" })
        .getByText(words("member.handed_to", { fromName: "Ada", album, name: "Ben" })),
      "Cy's list: Ada left and handed the album to Ben",
    ).toBeVisible({ timeout: 60_000 });
    await expect(rows, "Cy's list: only Cy and Ben").toHaveCount(2);

    // Ben's phone took a copy of each of Ada's photos first: after a restart, both open on Ben's
    // phone with hers off.
    await restartPhone(b, { instance: instances[1] });
    await b.goto(benAlbumPath);
    for (const name of PHOTOS) await expectLoaded(b, { name });

    // Cy sees and opens Ada's photos while Ada's phone is off.
    await c.goto(cyAlbumPath);
    for (const name of PHOTOS) await expectLoaded(c, { name });

    // Ben, the Admin, deletes one of Ada's photos; it leaves Cy's phone too.
    await b.goto(benAlbumPath);
    await b.getByRole("button", { name: copyText("gallery.view", { name: PHOTOS[0] }) }).click();
    await b.getByRole("button", { name: copyText("lightbox.more_options") }).click();
    await b.getByRole("menuitem", { name: copyText("lightbox.delete_2") }).click();
    const dialog = b.locator("wa-dialog[open]", {
      hasText: copyText("lightbox.delete", { name: PHOTOS[0] }),
    });
    await dialog.getByRole("button", { name: copyText("lightbox.delete_2") }).click();
    for (const page of [b, c]) {
      await expect(
        page.getByRole("button", { name: copyText("gallery.view", { name: PHOTOS[0] }) }),
      ).toHaveCount(0, {
        timeout: 60_000,
      });
      await expect(
        page.getByRole("button", { name: copyText("gallery.view", { name: PHOTOS[1] }) }),
      ).toHaveCount(1);
    }
  } finally {
    // Instances keep their state across specs; later specs find rows by name. A name never set cannot be saved empty.
    resumeAll();
    // join-flow's first-run phone is this one: it must start without an album.
    await leaveAlbum(c, { album, instance: instances[2] });
    for (const [i, page] of instancePages.slice(0, 3).entries()) {
      if (before[i]) await setName(page, { name: before[i] });
    }
  }
});

for (const cyOff of [false, true]) {
  test(`Cy, already in the album as a Viewer${cyOff ? " with his phone off at the handover" : ""}, reads that Ada handed it to Ben`, async ({
    instancePages,
    instances,
  }) => {
    test.setTimeout(360_000);
    const [a, b, c] = instancePages;
    const album = `Handover viewer ${Date.now().toString(36)}`;
    const beforeNames = [];
    try {
      await skipIntro([a, b, c]);
      const firstThree = instancePages.slice(0, 3);
      for (const [index, page] of firstThree.entries()) {
        beforeNames[index] = await setName(page, { name: NAMES[index] });
      }

      await createAlbum(a, { name: album, file: "handover-viewer.png", colour: 93 });
      const link = await copyInviteLink(a);
      const wants = words("album.wants_to_join", { folderName: album });

      await askToJoin(b, { link });
      await expect(a.getByText(wants)).toBeVisible({ timeout: 60_000 });
      await a
        .getByRole("button", { name: words("album.accept_as_collaborator"), exact: true })
        .click();
      await expect(b).toHaveURL(/\/albums\/[^/]+$/, { timeout: 60_000 });

      await askToJoin(c, { link });
      await expect(a.getByText(wants)).toBeVisible({ timeout: 60_000 });
      await a.getByRole("button", { name: words("album.accept_as_viewer"), exact: true }).click();
      await expect(c).toHaveURL(/\/albums\/[^/]+$/, { timeout: 60_000 });
      const cyAlbumPath = new URL(c.url()).pathname;
      await expect(c.getByText(words("notices.now_in_album", { albumName: album }))).toBeVisible();
      await expect(c.getByText(words("gallery.you_re_a_viewer_you", { who: "Ada" }))).toBeVisible();

      await a.goto("/sharing");
      await a
        .getByRole("link", { name: copyText("albums.invite_members_of", { name: album }) })
        .click();
      await expect(
        a
          .locator("li[data-member-key]")
          .filter({ hasText: "Ben" })
          .getByText(words("member.role_collaborator")),
      ).toBeVisible({ timeout: 60_000 });
      const id = new URL(a.url()).pathname.split("/").pop();
      const resumeCy = cyOff ? await pausePhone(instances[2]) : () => {};
      await a.getByRole("button", { name: copyText("album.more_options") }).click();
      await a.getByRole("menuitem", { name: words("album.leave_album") }).click();
      await a.getByRole("button", { name: words("album.hand_over_confirm"), exact: true }).click();
      await expect
        .poll(
          async () => {
            const response = await a
              .context()
              .request.get(new URL("/__state", instances[0].url).href);
            const state: unknown = await response.json();
            if (!isStateBody(state)) throw new Error("/__state has no folders list");
            return state.folders.some((folder) => folder.id === id);
          },
          { message: "the album leaves Ada's phone", timeout: 90_000, intervals: [200] },
        )
        .toBe(false);
      resumeCy();
      if (cyOff) await c.goto(cyAlbumPath);

      const line = c.getByText(
        words("notices.admin_changed", { fromName: "Ada", album, name: "Ben" }),
      );
      await expect(line).toBeVisible({ timeout: 60_000 });
      await expect(c.getByText(words("notices.now_in_album", { albumName: album }))).toHaveCount(0);
      await expect(c.getByText(words("gallery.you_re_a_viewer_you", { who: "Ben" }))).toBeVisible();

      await c
        .getByRole("button", { name: copyText("albums.dismiss_notice_about", { name: album }) })
        .click();
      await expect(line).toHaveCount(0);
      await c.goto(cyAlbumPath);
      await expect(c.getByText(words("gallery.you_re_a_viewer_you", { who: "Ben" }))).toBeVisible();
      await expect(line).toHaveCount(0);
    } finally {
      resumeAll();
      await leaveAlbum(c, { album, instance: instances[2] });
      for (const [i, page] of instancePages.slice(0, 3).entries()) {
        if (beforeNames[i]) await setName(page, { name: beforeNames[i] });
      }
    }
  });
}

test("Ada hands the album to Ben, a Viewer, from his Members row; Ben's phone is the Admin", async ({
  instancePages,
  instances,
}) => {
  test.setTimeout(360_000);
  const [a, b] = instancePages;
  const album = `Handover row ${Date.now().toString(36)}`;
  const beforeNames = [];
  try {
    await skipIntro([a, b]);
    for (const [index, page] of [a, b].entries()) {
      beforeNames[index] = await setName(page, { name: NAMES[index] });
    }

    await createAlbum(a, { name: album, file: "handover-row.png", colour: 94 });
    const link = await copyInviteLink(a);
    await askToJoin(b, { link });
    await expect(a.getByText(words("album.wants_to_join", { folderName: album }))).toBeVisible({
      timeout: 60_000,
    });
    await a.getByRole("button", { name: words("album.accept_as_viewer"), exact: true }).click();
    await expect(b).toHaveURL(/\/albums\/[^/]+$/, { timeout: 60_000 });
    const benAlbumPath = new URL(b.url()).pathname;
    await a.goto("/sharing");
    await a
      .getByRole("link", { name: copyText("albums.invite_members_of", { name: album }) })
      .click();
    const id = new URL(a.url()).pathname.split("/").pop();
    const row = a.locator("li[data-member-key]").filter({ hasText: "Ben" });
    await expect(row.getByText(words("member.role_viewer"))).toBeVisible({ timeout: 60_000 });

    const hand = row.getByRole("button", {
      name: words("album.hand_over_to", { album, name: "Ben" }),
      exact: true,
    });
    await expect(hand, "Ben's row offers the handover").toBeVisible();
    await hand.click();
    const confirm = a.getByRole("dialog", {
      name: words("album.hand_over_title", { album, name: "Ben" }),
    });
    await expect(confirm, "Ada's confirm names Ben").toBeVisible();
    await a.getByRole("button", { name: words("album.hand_over_confirm"), exact: true }).click();
    await expect
      .poll(
        async () => {
          const res = await a.context().request.get(new URL("/__state", instances[0].url).href);
          const state: unknown = await res.json();
          if (!isStateBody(state)) throw new Error("/__state has no folders list");
          return state.folders.some((folder) => folder.id === id);
        },
        { message: "the album leaves Ada's phone", timeout: 90_000, intervals: [200] },
      )
      .toBe(false);
    await expect(a).toHaveURL(/\/sharing$/, { timeout: 30_000 });

    await b.goto(benAlbumPath.replace("/albums/", "/sharing/"));
    await expect(b.getByText(words("notices.made_admin", { fromName: "Ada", album }))).toBeVisible({
      timeout: 60_000,
    });
  } finally {
    resumeAll();
    for (const [i, page] of [a, b].entries()) {
      if (beforeNames[i]) await setName(page, { name: beforeNames[i] });
    }
  }
});

interface HoldersLineOptions {
  step: string;
  phone: string;
  file: string;
  text: string;
}

/** Opens the photo, expects its holders line to read exactly `text`, and closes it. */
async function expectHoldersLine(page: Page, options: HoldersLineOptions) {
  await page
    .getByRole("button", { name: copyText("gallery.view", { name: options.file }) })
    .click();
  // 60 s: the full photo can take that long to arrive on a loaded runner; the wait ends when the text matches.
  await expect(
    page.locator(".justus-holders-text"),
    `${options.step} · ${options.phone}'s phone: ${options.file}`,
  ).toHaveText(options.text, { timeout: 60_000 });
  await closePhoto(page);
}

interface AddPhotoOptions {
  file: string;
  colour: number;
}

async function addPhoto(page: Page, options: AddPhotoOptions) {
  await page.setInputFiles("input[type=file]", {
    name: options.file,
    mimeType: "image/png",
    buffer: pngOf(...runColour(options.colour)),
  });
  await expect(
    page
      .getByRole("button", { name: copyText("gallery.view", { name: options.file }) })
      .locator("img"),
  ).toBeAttached({
    timeout: 20_000,
  });
}

interface ExpectMembersOptions {
  album: string;
  step: string;
  phone: string;
  rows: number;
  inFull: number;
}

async function expectMembers(page: Page, options: ExpectMembersOptions) {
  await page.goto("/sharing");
  await page
    .getByRole("link", { name: copyText("albums.invite_members_of", { name: options.album }) })
    .click();
  const list = page.locator("li[data-member-key]");
  // 60 s: the people list follows the handover over the hub.
  await expect(list, `${options.step} · ${options.phone}'s phone: Members rows`).toHaveCount(
    options.rows,
    { timeout: 60_000 },
  );
  for (const row of await list.all()) {
    await expect(row, `${options.step} · ${options.phone}'s phone: Members row`).toContainText(
      words("members.n_in_full", { n: options.inFull }),
      { timeout: 60_000 },
    );
  }
}

test("after Ada hands the album to Ben, every holders line and Members row on all three phones is right", async ({
  instancePages,
  instances,
}) => {
  test.setTimeout(480_000);
  const [a, b, c] = instancePages;
  const album = `Handover holders ${Date.now().toString(36)}`;
  const ADA = "handover-holders-ada.png";
  const BEN = "handover-holders-ben.png";
  const BEN2 = "handover-holders-ben-2.png";
  const beforeNames = [];
  function line(names: string) {
    return words("holders.on_and_your_phone", { names });
  }
  try {
    await skipIntro([a, b, c]);
    const firstThree = instancePages.slice(0, 3);
    for (const [index, page] of firstThree.entries()) {
      beforeNames[index] = await setName(page, { name: NAMES[index] });
    }

    await createAlbum(a, { name: album, file: ADA, colour: 94 });
    const adaPath = new URL(a.url()).pathname;
    const link = await copyInviteLink(a);
    const wants = words("album.wants_to_join", { folderName: album });

    await askToJoin(b, { link });
    await expect(a.getByText(wants)).toBeVisible({ timeout: 60_000 });
    await a
      .getByRole("button", { name: words("album.accept_as_collaborator"), exact: true })
      .click();
    await expect(b).toHaveURL(/\/albums\/[^/]+$/, { timeout: 60_000 });
    const benPath = new URL(b.url()).pathname;

    await askToJoin(c, { link });
    await expect(a.getByText(wants)).toBeVisible({ timeout: 60_000 });
    await a.getByRole("button", { name: words("album.accept_as_viewer"), exact: true }).click();
    await expect(c).toHaveURL(/\/albums\/[^/]+$/, { timeout: 60_000 });
    const cyPath = new URL(c.url()).pathname;

    await addPhoto(b, { file: BEN, colour: 95 });
    await a.goto(adaPath);
    await expectLoaded(a, { name: BEN });
    await expectLoaded(c, { name: ADA });
    await expectLoaded(c, { name: BEN });

    await a.goto(adaPath);
    await b.goto(benPath);
    await c.goto(cyPath);
    for (const file of [ADA, BEN]) {
      // Opening a photo gives that phone the full copy, so every line waits on the other phones' opens.
      await Promise.all([
        expectHoldersLine(c, { step: "before", phone: "Cy", file, text: line("Ada's, Ben's") }),
        expectHoldersLine(b, { step: "before", phone: "Ben", file, text: line("Ada's, Cy's") }),
        expectHoldersLine(a, { step: "before", phone: "Ada", file, text: line("Ben's, Cy's") }),
      ]);
    }

    // Ada hands the album to Ben.
    await a.goto("/sharing");
    await a
      .getByRole("link", { name: copyText("albums.invite_members_of", { name: album }) })
      .click();
    await expect(
      a
        .locator("li[data-member-key]")
        .filter({ hasText: "Ben" })
        .getByText(words("member.role_collaborator")),
    ).toBeVisible({ timeout: 60_000 });
    const id = new URL(a.url()).pathname.split("/").pop();
    await a.getByRole("button", { name: copyText("album.more_options") }).click();
    await a.getByRole("menuitem", { name: words("album.leave_album") }).click();
    await a.getByRole("button", { name: words("album.hand_over_confirm"), exact: true }).click();
    await expect
      .poll(
        async () => {
          const res = await a.context().request.get(new URL("/__state", instances[0].url).href);
          const state: unknown = await res.json();
          if (!isStateBody(state)) throw new Error("/__state has no folders list");
          return state.folders.some((f) => f.id === id);
        },
        { message: "the album leaves Ada's phone", timeout: 90_000, intervals: [200] },
      )
      .toBe(false);

    // Ada's phone is still on: her photos no longer name it.
    for (const [page, phone] of [
      [b, "Ben"],
      [c, "Cy"],
    ] as const) {
      await expectMembers(page, { album, step: "after, Ada on", phone, rows: 2, inFull: 2 });
    }
    await b.goto(benPath);
    await c.goto(cyPath);
    for (const file of [ADA, BEN]) {
      await Promise.all([
        expectHoldersLine(c, { step: "after, Ada on", phone: "Cy", file, text: line("Ben's") }),
        expectHoldersLine(b, { step: "after, Ada on", phone: "Ben", file, text: line("Cy's") }),
      ]);
    }

    // Ada's phone off: Ben adds a photo and all three lines still read the same.
    await pausePhone(instances[0]);
    await b.goto(benPath);
    await addPhoto(b, { file: BEN2, colour: 96 });
    await expectLoaded(c, { name: BEN2 });
    await b.goto(benPath);
    await c.goto(cyPath);
    for (const file of [ADA, BEN, BEN2]) {
      await Promise.all([
        expectHoldersLine(c, { step: "after, Ada off", phone: "Cy", file, text: line("Ben's") }),
        expectHoldersLine(b, { step: "after, Ada off", phone: "Ben", file, text: line("Cy's") }),
      ]);
    }
    // Each phone has opened every photo by now, so the rows say all three are in full.
    for (const [page, phone] of [
      [b, "Ben"],
      [c, "Cy"],
    ] as const) {
      await expectMembers(page, { album, step: "after, Ada off", phone, rows: 2, inFull: 3 });
    }
  } finally {
    resumeAll();
    await leaveAlbum(c, { album, instance: instances[2] });
    for (const [i, page] of instancePages.slice(0, 3).entries()) {
      if (beforeNames[i]) await setName(page, { name: beforeNames[i] });
    }
  }
});

interface ExpectRowPhotosOptions {
  album: string;
  step: string;
  phone: string;
  name: string;
  text: string;
}

async function expectRowPhotos(page: Page, options: ExpectRowPhotosOptions) {
  await page.goto("/sharing");
  await page
    .getByRole("link", { name: copyText("albums.invite_members_of", { name: options.album }) })
    .click();
  const row = page
    .locator("li[data-member-key]")
    .filter({ has: page.getByText(new RegExp(`^${options.name}\\b`)) });
  await expect(
    row.locator("[data-member-photos]"),
    `${options.step} · ${options.phone}'s phone: ${options.name}'s row`,
  ).toHaveText(options.text, { timeout: 60_000 });
}

test("after Ada hands her three photos to Ben, his row says he has them in full on Ben's and Cy's phones before anyone opens one", async ({
  instancePages,
  instances,
}) => {
  test.setTimeout(420_000);
  const [a, b, c] = instancePages;
  const stamp = Date.now().toString(36);
  const album = `Handover all ${stamp}`;
  const FILES = ["handover-full-1.png", "handover-full-2.png", "handover-full-3.png"];
  const beforeNames = [];
  try {
    await skipIntro([a, b, c]);
    const firstThree = instancePages.slice(0, 3);
    for (const [index, page] of firstThree.entries()) {
      beforeNames[index] = await setName(page, { name: NAMES[index] });
    }

    await createAlbum(a, { name: album, file: FILES[0], colour: 130 });
    await addPhoto(a, { file: FILES[1], colour: 131 });
    await addPhoto(a, { file: FILES[2], colour: 132 });
    const link = await copyInviteLink(a);
    const wants = words("album.wants_to_join", { folderName: album });

    await askToJoin(b, { link });
    await expect(a.getByText(wants)).toBeVisible({ timeout: 60_000 });
    await a
      .getByRole("button", { name: words("album.accept_as_collaborator"), exact: true })
      .click();
    await expect(b).toHaveURL(/\/albums\/[^/]+$/, { timeout: 60_000 });

    await askToJoin(c, { link });
    await expect(a.getByText(wants)).toBeVisible({ timeout: 60_000 });
    await a.getByRole("button", { name: words("album.accept_as_viewer"), exact: true }).click();
    await expect(c).toHaveURL(/\/albums\/[^/]+$/, { timeout: 60_000 });
    const cyPath = new URL(c.url()).pathname;

    // Previews only: never click View before the rows are read, opening a photo records it and hides the bug.
    for (const page of [b, c]) {
      for (const file of FILES) await expectLoaded(page, { name: file });
    }

    await a.goto("/sharing");
    await a
      .getByRole("link", { name: copyText("albums.invite_members_of", { name: album }) })
      .click();
    const id = new URL(a.url()).pathname.split("/").pop();
    const row = a.locator("li[data-member-key]").filter({ hasText: "Ben" });
    await expect(row.getByText(words("member.role_collaborator"))).toBeVisible({ timeout: 60_000 });
    await row
      .getByRole("button", {
        name: words("album.hand_over_to", { album, name: "Ben" }),
        exact: true,
      })
      .click();
    await a.getByRole("button", { name: words("album.hand_over_confirm"), exact: true }).click();
    await expect
      .poll(
        async () => {
          const res = await a.context().request.get(new URL("/__state", instances[0].url).href);
          const state: unknown = await res.json();
          if (!isStateBody(state)) throw new Error("/__state has no folders list");
          return state.folders.some((f) => f.id === id);
        },
        { message: "the album leaves Ada's phone", timeout: 90_000, intervals: [200] },
      )
      .toBe(false);

    const full = words("members.n_in_full", { n: 3 });
    await expectRowPhotos(b, {
      album,
      step: "after, nobody opened",
      phone: "Ben",
      name: "Ben",
      text: full,
    });
    await expectRowPhotos(c, {
      album,
      step: "after, nobody opened",
      phone: "Cy",
      name: "Ben",
      text: full,
    });

    await pausePhone(instances[0]);
    await c.goto(cyPath);
    await expectHoldersLine(c, {
      step: "Ada off",
      phone: "Cy",
      file: FILES[0],
      text: words("holders.on_and_your_phone", { names: "Ben's" }),
    });
  } finally {
    resumeAll();
    await leaveAlbum(c, { album, instance: instances[2] });
    for (const [i, page] of instancePages.slice(0, 3).entries()) {
      if (beforeNames[i]) await setName(page, { name: beforeNames[i] });
    }
  }
});

test("Ada's links sent before she hands the album on: an old link after a handover reaches Ben, an ended one stays ended", async ({
  instancePages,
  instances,
}) => {
  test.setTimeout(360_000);
  const [a, b, c] = instancePages;
  const album = `Old link ${Date.now().toString(36)}`;
  const beforeNames = [];
  try {
    await skipIntro([a, b, c]);
    const firstThree = instancePages.slice(0, 3);
    for (const [index, page] of firstThree.entries()) {
      beforeNames[index] = await setName(page, { name: NAMES[index] });
    }

    await createAlbum(a, { name: album, file: "old-link-ada.png", colour: 94 });
    const linkLive = await copyInviteLink(a);
    await a.getByRole("combobox", { name: copyText("invite.link_works_for") }).selectOption("7d");
    await a.evaluate(() => navigator.clipboard.writeText(""));
    await a.getByRole("button", { name: words("invite.make_a_new_link"), exact: true }).click();
    await expect.poll(() => a.evaluate(() => navigator.clipboard.readText())).toMatch(/#i=/);
    const linkEnded = await a.evaluate(() => navigator.clipboard.readText());
    expect(linkEnded).not.toBe(linkLive);
    const rows = a.locator("[data-link-row]");
    await expect(rows).toHaveCount(2, { timeout: 20_000 });
    // The newest link is listed first.
    await rows
      .first()
      .getByRole("button", { name: /^End the link that works until/ })
      .click();
    await a
      .locator("wa-dialog[open]")
      .getByRole("button", { name: words("invite.end_link"), exact: true })
      .click();
    await expect(rows).toHaveCount(1, { timeout: 20_000 });

    // Ben joins as a Collaborator.
    await askToJoin(b, { link: linkLive });
    await expect(a.getByText(words("album.wants_to_join", { folderName: album }))).toBeVisible({
      timeout: 60_000,
    });
    await a
      .getByRole("button", { name: words("album.accept_as_collaborator"), exact: true })
      .click();
    await expect(b).toHaveURL(/\/albums\/[^/]+$/, { timeout: 60_000 });

    // Ada hands the album to Ben and her phone goes off.
    await a.goto("/sharing");
    await a
      .getByRole("link", { name: copyText("albums.invite_members_of", { name: album }) })
      .click();
    await expect(
      a
        .locator("li[data-member-key]")
        .filter({ hasText: "Ben" })
        .getByText(words("member.role_collaborator")),
    ).toBeVisible({ timeout: 60_000 });
    const id = new URL(a.url()).pathname.split("/").pop();
    await a.getByRole("button", { name: copyText("album.more_options") }).click();
    await a.getByRole("menuitem", { name: words("album.leave_album") }).click();
    await a.getByRole("button", { name: words("album.hand_over_confirm"), exact: true }).click();
    await expect
      .poll(
        async () => {
          const res = await a.context().request.get(new URL("/__state", instances[0].url).href);
          const state: unknown = await res.json();
          if (!isStateBody(state)) throw new Error("/__state has no folders list");
          return state.folders.some((folder) => folder.id === id);
        },
        { message: "the album leaves Ada's phone", timeout: 90_000, intervals: [200] },
      )
      .toBe(false);
    await pausePhone(instances[0]);

    // Cy opens the ended link: it stays ended, and Ben sees no request.
    await c.goto("/join");
    await c.getByLabel(copyText("albums.invite_link")).fill(linkEnded);
    await c.getByRole("button", { name: copyText("albums.ask_to_join"), exact: true }).click();
    // 60 s: Cy's phone re-points the ask to Ben, whose phone opens it and refuses it.
    const ended = c.getByRole("dialog", { name: pattern("join_request.owner_ended_this_link") });
    await expect(ended).toBeVisible({ timeout: 60_000 });
    await b.goto("/sharing");
    await b
      .getByRole("link", { name: copyText("albums.invite_members_of", { name: album }) })
      .click();
    const card = b.locator(".ui-request-card").filter({ hasText: "Cy" });
    await expect(card).toHaveCount(0);
    await ended.getByRole("button", { name: words("invite.close") }).click();

    // Cy opens the live link: Ben sees the request with the same three words.
    await askToJoin(c, { link: linkLive });
    const cyDialog = c.getByRole("dialog", { name: pattern("invite.waiting_for_to_let_you_in") });
    await expect(cyDialog.getByText(/^[a-z]+ [a-z]+ [a-z]+$/)).toBeVisible({ timeout: 20_000 });
    const cyWords = await cyDialog.innerText();
    // 60 s: Cy's request travels to Ben's phone.
    await expect(card.getByText(words("album.check_code"))).toBeVisible({ timeout: 60_000 });
    const code = (await card.locator(".text-lg").innerText()).trim();
    expect(cyWords, "Cy's screen shows the words on Ben's card").toContain(code);
    await expect(
      c.getByRole("button", {
        name: `${words("albums.waiting_for_to_accept", { owner: "Ben" })}: ${album}`,
      }),
      "Cy's row names Ben once Ada has left",
    ).toBeVisible({ timeout: 20_000 });
    await card
      .getByRole("button", { name: words("album.accept_as_collaborator"), exact: true })
      .click();

    // Cy gets in and reads Ada's photo while her phone is off.
    await expect(c).toHaveURL(/\/albums\/[^/]+$/, { timeout: 60_000 });
    await expectLoaded(c, { name: "old-link-ada.png" });
  } finally {
    resumeAll();
    await leaveAlbum(c, { album, instance: instances[2] });
    for (const [i, page] of instancePages.slice(0, 3).entries()) {
      if (beforeNames[i]) await setName(page, { name: beforeNames[i] });
    }
  }
});

interface RoleInOptions {
  instance: HubInstance;
  path: string | undefined;
}

async function roleIn(page: Page, options: RoleInOptions) {
  const response = await page.context().request.get(new URL("/__state", options.instance.url).href);
  const body: unknown = await response.json();
  if (!isStateBody(body)) throw new Error(`no folder list at ${options.instance.url}/__state`);
  const folder = body.folders.find((f) => f.id === options.path?.split("/").pop());
  return folder && "role" in folder && typeof folder.role === "string" ? folder.role : undefined;
}

interface HandToOptions {
  instance: HubInstance;
  album: string;
  name: string;
}

async function handTo(page: Page, options: HandToOptions) {
  const { instance, album, name } = options;
  await page.goto("/sharing");
  await page
    .getByRole("link", { name: copyText("albums.invite_members_of", { name: album }) })
    .click();
  const { pathname } = new URL(page.url());
  // Name at the start of the row text (a "(you)" suffix is allowed); a bare substring also hits other rows.
  const row = page
    .locator("li[data-member-key]")
    .filter({ has: page.getByText(new RegExp(`^${name}\\b`)) });
  await expect(row.getByText(words("member.role_collaborator"))).toBeVisible({ timeout: 60_000 });
  await row
    .getByRole("button", { name: words("album.hand_over_to", { album, name }), exact: true })
    .click();
  await page.getByRole("button", { name: words("album.hand_over_confirm"), exact: true }).click();
  await expect
    .poll(() => roleIn(page, { instance, path: pathname }), {
      message: `the album leaves ${instance.url}`,
      timeout: 90_000,
      intervals: [200],
    })
    .toBeUndefined();
}

interface ExpectFullPhotoOptions {
  file: string;
}

async function expectFullPhoto(page: Page, options: ExpectFullPhotoOptions) {
  const { file } = options;
  await page.getByRole("button", { name: copyText("gallery.view", { name: file }) }).click();
  // 90 s: the full photo comes from a phone that is on; it never arrives if no phone holds it.
  await expect(page.locator(".justus-holders-text")).toHaveText(/^On (.+ and )?your phone/, {
    timeout: 90_000,
  });
  await closePhoto(page);
}

test("Summer handed on twice, Ada to Ben then Ben to Cy: with both their phones off, Cy and Dee open every photo in full and see each other's new ones", async ({
  instancePages,
  instances,
}) => {
  test.setTimeout(360_000);
  const [a, b, c, d] = instancePages;
  const album = `Twice ${Date.now().toString(36)}`;
  const beforeNames: string[] = [];
  const paths: Record<string, string> = {};
  try {
    await skipIntro([a, b, c, d]);
    for (const [index, page] of instancePages.entries()) {
      beforeNames[index] = await setName(page, { name: NAMES[index] });
    }

    await createAlbum(a, { name: album, file: "twice-ada.png", colour: 97 });
    paths.Ada = new URL(a.url()).pathname;
    const link = await copyInviteLink(a);
    const joiners: [Page, string][] = [
      [b, "Ben"],
      [c, "Cy"],
      [d, "Dee"],
    ];
    for (const [page, name] of joiners) {
      await askToJoin(page, { link });
      // 60 s: the join request travels over the hub to Ada's phone.
      await a
        .locator(".ui-request-card")
        .filter({ hasText: name })
        .getByRole("button", { name: words("album.accept_as_collaborator"), exact: true })
        .click({ timeout: 60_000 });
      await expect(page).toHaveURL(/\/albums\/[^/]+$/, { timeout: 60_000 });
      paths[name] = new URL(page.url()).pathname;
    }

    // Cy and Dee only see previews here: opening a photo would fetch the full copy and hide the bug.
    await b.goto(paths.Ben);
    await addPhoto(b, { file: "twice-ben.png", colour: 98 });
    const viewers: [Page, string][] = [
      [c, "Cy"],
      [d, "Dee"],
    ];
    for (const [page, name] of viewers) {
      await page.goto(paths[name]);
      await expectLoaded(page, { name: "twice-ada.png" });
      await expectLoaded(page, { name: "twice-ben.png" });
    }

    await handTo(a, { instance: instances[0], album, name: "Ben" });
    await pausePhone(instances[0]);
    await handTo(b, { instance: instances[1], album, name: "Cy" });
    await pausePhone(instances[1]);

    const fullViewers: [Page, string][] = [
      [d, "Dee"],
      [c, "Cy"],
    ];
    for (const [page, name] of fullViewers) {
      await page.goto(paths[name]);
      await expectFullPhoto(page, { file: "twice-ada.png" });
      await expectFullPhoto(page, { file: "twice-ben.png" });
    }

    await d.goto(paths.Dee);
    await addPhoto(d, { file: "twice-dee.png", colour: 99 });
    await c.goto(paths.Cy);
    await expectLoaded(c, { name: "twice-dee.png" });
    await addPhoto(c, { file: "twice-cy.png", colour: 100 });
    await d.goto(paths.Dee);
    await expectLoaded(d, { name: "twice-cy.png" });
  } finally {
    resumeAll();
    // Each step has its own try/catch: a cleanup failure must not hide the body's error.
    interface AttemptOptions {
      step: () => Promise<unknown>;
    }
    async function attempt(what: string, options: AttemptOptions) {
      await options.step().catch((error: unknown) => {
        console.log(`twice cleanup, ${what}: ${String(error).split("\n")[0]}`);
      });
    }
    const leavers: [Page, HubInstance, string][] = [
      [b, instances[1], "Ben"],
      [c, instances[2], "Cy"],
      [d, instances[3], "Dee"],
    ];
    for (const [page, instance, who] of leavers) {
      await attempt(`${who} leaves`, {
        step: async () => {
          if ((await roleIn(page, { instance, path: paths[who] })) === "member") {
            await leaveAlbum(page, { album, instance });
          }
        },
      });
    }
    const deleters: [Page, HubInstance, string][] = [
      [a, instances[0], "Ada"],
      [b, instances[1], "Ben"],
      [c, instances[2], "Cy"],
    ];
    for (const [page, instance, who] of deleters) {
      await attempt(`${who} deletes`, {
        step: async () => {
          if ((await roleIn(page, { instance, path: paths[who] })) !== "creator") return;
          await page.goto("/sharing");
          await page
            .getByRole("link", { name: copyText("albums.invite_members_of", { name: album }) })
            .click();
          await page.getByRole("button", { name: copyText("album.more_options") }).click();
          await page.getByRole("menuitem", { name: words("album.delete_album") }).click();
          await page
            .getByRole("button", { name: words("album.delete_album"), exact: true })
            .click();
          await expect
            .poll(() => roleIn(page, { instance, path: paths[who] }), { timeout: 30_000 })
            .toBeUndefined();
        },
      });
    }
    for (const [i, page] of instancePages.entries()) {
      const name = beforeNames[i];
      if (name) await attempt(`name ${i}`, { step: () => setName(page, { name }) });
    }
  }
});
