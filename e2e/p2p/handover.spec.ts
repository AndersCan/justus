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
// @ts-nocheck: the hub fixtures are untyped .mjs
import { copyText } from "../copy.js";
import { expect, test } from "../hub/fixtures.mjs";
import { pngOf, runColour } from "../add-photos.js";
import {
  askToJoin,
  closePhoto,
  copyInviteLink,
  createAlbum,
  pattern,
  pausePhone,
  restartPhone,
  resumeAll,
  skipIntro,
  words,
} from "./steps";

const NAMES = ["Ada", "Ben", "Cy", "Dee"];
const PHOTOS = ["handover-ada.png", "handover-ada-2.png"];

async function expectLoaded(page, name) {
  const img = page
    .getByRole("button", { name: copyText("gallery.view", { name: name }) })
    .locator("img");
  await expect(img).toBeAttached({ timeout: 60_000 });
  await expect
    .poll(() => img.evaluate((i) => i.naturalWidth), { timeout: 60_000 })
    .toBeGreaterThan(0);
}
const before = [];

async function setName(page, name) {
  await page.goto("/settings");
  const field = page.getByRole("textbox", { name: copyText("settings.your_name"), exact: true });
  // The saved name loads after the page: filled before it arrives, the field reads "CyCy".
  await expect(field).not.toHaveValue("");
  const was = await field.inputValue();
  // A phone named by an earlier run (--repeat-each) keeps its name; filling it again appends.
  if (was === name) return was;
  await field.fill(name);
  await page.getByRole("button", { name: copyText("friend_sheet.save"), exact: true }).click();
  await expect(field).toHaveValue(name);
  return was;
}

async function leaveAlbum(page, album, instance) {
  // A run that failed before Cy got in has nothing to leave. Ask the backend: a page that has not loaded shows no albums either.
  const res = await page.context().request.get(new URL("/__state", instance.url).href);
  if ((await res.json()).folders.length === 0) return;
  await page.goto("/sharing");
  await page
    .getByRole("link", { name: copyText("albums.invite_members_of", { name: album }) })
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
    for (const [i, page] of instancePages.slice(0, 3).entries())
      before[i] = await setName(page, NAMES[i]);

    await createAlbum(a, album, "handover-ada.png", 91);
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
    await askToJoin(b, link, album);
    // 60 s: the join request travels over the hub to Ada's phone.
    await expect(a.getByText(wants)).toBeVisible({ timeout: 60_000 });
    await a
      .getByRole("button", { name: words("album.accept_as_collaborator"), exact: true })
      .click();
    // 60 s: the album reaches Ben's phone after Ada accepts.
    await expect(b).toHaveURL(/\/albums\/[^/]+$/, { timeout: 60_000 });
    const benAlbumPath = new URL(b.url()).pathname;

    // Cy asks with the same link and waits.
    await askToJoin(c, link, album);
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
          return (await res.json()).folders.some((f) => f.id === id);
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
    await restartPhone(b, instances[1]);
    await b.goto(benAlbumPath);
    for (const name of PHOTOS) await expectLoaded(b, name);

    // Cy sees and opens Ada's photos while Ada's phone is off.
    await c.goto(cyAlbumPath);
    for (const name of PHOTOS) await expectLoaded(c, name);

    // Ben, the Admin, deletes one of Ada's photos; it leaves Cy's phone too.
    await b.goto(benAlbumPath);
    await b.getByRole("button", { name: copyText("gallery.view", { name: PHOTOS[0] }) }).click();
    await b.getByRole("button", { name: copyText("album.more_options") }).click();
    await b.getByRole("menuitem", { name: copyText("album.delete_2") }).click();
    const dialog = b.locator("wa-dialog[open]", {
      hasText: copyText("album.delete", { name: PHOTOS[0] }),
    });
    await dialog.getByRole("button", { name: copyText("album.delete_2") }).click();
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
    await leaveAlbum(c, album, instances[2]);
    for (const [i, page] of instancePages.slice(0, 3).entries()) {
      if (before[i]) await setName(page, before[i]);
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
      for (const [i, page] of instancePages.slice(0, 3).entries())
        beforeNames[i] = await setName(page, NAMES[i]);

      await createAlbum(a, album, "handover-viewer.png", 93);
      const link = await copyInviteLink(a);
      const wants = words("album.wants_to_join", { folderName: album });

      await askToJoin(b, link, album);
      await expect(a.getByText(wants)).toBeVisible({ timeout: 60_000 });
      await a
        .getByRole("button", { name: words("album.accept_as_collaborator"), exact: true })
        .click();
      await expect(b).toHaveURL(/\/albums\/[^/]+$/, { timeout: 60_000 });

      await askToJoin(c, link, album);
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
            const res = await a.context().request.get(new URL("/__state", instances[0].url).href);
            return (await res.json()).folders.some((f) => f.id === id);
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
      await leaveAlbum(c, album, instances[2]);
      for (const [i, page] of instancePages.slice(0, 3).entries()) {
        if (beforeNames[i]) await setName(page, beforeNames[i]);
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
    for (const [i, page] of [a, b].entries()) beforeNames[i] = await setName(page, NAMES[i]);

    await createAlbum(a, album, "handover-row.png", 94);
    const link = await copyInviteLink(a);
    await askToJoin(b, link, album);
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
          return (await res.json()).folders.some((f) => f.id === id);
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
      if (beforeNames[i]) await setName(page, beforeNames[i]);
    }
  }
});

/** Opens the photo, expects its holders line to read exactly `text`, and closes it. */
async function expectHoldersLine(page, step, phone, file, text) {
  await page.getByRole("button", { name: copyText("gallery.view", { name: file }) }).click();
  // 60 s: the full photo can take that long to arrive on a loaded runner; the wait ends when the text matches.
  await expect(
    page.locator(".justus-holders-text"),
    `${step} · ${phone}'s phone: ${file}`,
  ).toHaveText(text, { timeout: 60_000 });
  await closePhoto(page);
}

async function addPhoto(page, file, colour) {
  await page.setInputFiles("input[type=file]", {
    name: file,
    mimeType: "image/png",
    buffer: pngOf(...runColour(colour)),
  });
  await expect(
    page.getByRole("button", { name: copyText("gallery.view", { name: file }) }).locator("img"),
  ).toBeAttached({
    timeout: 20_000,
  });
}

async function expectMembers(page, album, step, phone, rows, inFull) {
  await page.goto("/sharing");
  await page
    .getByRole("link", { name: copyText("albums.invite_members_of", { name: album }) })
    .click();
  const list = page.locator("li[data-member-key]");
  // 60 s: the people list follows the handover over the hub.
  await expect(list, `${step} · ${phone}'s phone: Members rows`).toHaveCount(rows, {
    timeout: 60_000,
  });
  for (const row of await list.all()) {
    await expect(row, `${step} · ${phone}'s phone: Members row`).toContainText(
      words("members.n_in_full", { n: inFull }),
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
  const line = (names) => words("holders.on_and_your_phone", { names });
  try {
    await skipIntro([a, b, c]);
    for (const [i, page] of instancePages.slice(0, 3).entries())
      beforeNames[i] = await setName(page, NAMES[i]);

    await createAlbum(a, album, ADA, 94);
    const adaPath = new URL(a.url()).pathname;
    const link = await copyInviteLink(a);
    const wants = words("album.wants_to_join", { folderName: album });

    await askToJoin(b, link, album);
    await expect(a.getByText(wants)).toBeVisible({ timeout: 60_000 });
    await a
      .getByRole("button", { name: words("album.accept_as_collaborator"), exact: true })
      .click();
    await expect(b).toHaveURL(/\/albums\/[^/]+$/, { timeout: 60_000 });
    const benPath = new URL(b.url()).pathname;

    await askToJoin(c, link, album);
    await expect(a.getByText(wants)).toBeVisible({ timeout: 60_000 });
    await a.getByRole("button", { name: words("album.accept_as_viewer"), exact: true }).click();
    await expect(c).toHaveURL(/\/albums\/[^/]+$/, { timeout: 60_000 });
    const cyPath = new URL(c.url()).pathname;

    await addPhoto(b, BEN, 95);
    await a.goto(adaPath);
    await expectLoaded(a, BEN);
    await expectLoaded(c, ADA);
    await expectLoaded(c, BEN);

    await a.goto(adaPath);
    await b.goto(benPath);
    await c.goto(cyPath);
    for (const file of [ADA, BEN]) {
      // Opening a photo gives that phone the full copy, so every line waits on the other phones' opens.
      await Promise.all([
        expectHoldersLine(c, "before", "Cy", file, line("Ada's, Ben's")),
        expectHoldersLine(b, "before", "Ben", file, line("Ada's, Cy's")),
        expectHoldersLine(a, "before", "Ada", file, line("Ben's, Cy's")),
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
          return (await res.json()).folders.some((f) => f.id === id);
        },
        { message: "the album leaves Ada's phone", timeout: 90_000, intervals: [200] },
      )
      .toBe(false);

    // Ada's phone is still on: her photos no longer name it.
    for (const [page, phone] of [
      [b, "Ben"],
      [c, "Cy"],
    ]) {
      await expectMembers(page, album, "after, Ada on", phone, 2, 2);
    }
    await b.goto(benPath);
    await c.goto(cyPath);
    for (const file of [ADA, BEN]) {
      await Promise.all([
        expectHoldersLine(c, "after, Ada on", "Cy", file, line("Ben's")),
        expectHoldersLine(b, "after, Ada on", "Ben", file, line("Cy's")),
      ]);
    }

    // Ada's phone off: Ben adds a photo and all three lines still read the same.
    await pausePhone(instances[0]);
    await b.goto(benPath);
    await addPhoto(b, BEN2, 96);
    await expectLoaded(c, BEN2);
    await b.goto(benPath);
    await c.goto(cyPath);
    for (const file of [ADA, BEN, BEN2]) {
      await Promise.all([
        expectHoldersLine(c, "after, Ada off", "Cy", file, line("Ben's")),
        expectHoldersLine(b, "after, Ada off", "Ben", file, line("Cy's")),
      ]);
    }
    // Each phone has opened every photo by now, so the rows say all three are in full.
    for (const [page, phone] of [
      [b, "Ben"],
      [c, "Cy"],
    ]) {
      await expectMembers(page, album, "after, Ada off", phone, 2, 3);
    }
  } finally {
    resumeAll();
    await leaveAlbum(c, album, instances[2]);
    for (const [i, page] of instancePages.slice(0, 3).entries()) {
      if (beforeNames[i]) await setName(page, beforeNames[i]);
    }
  }
});

async function expectRowPhotos(page, album, step, phone, name, text) {
  await page.goto("/sharing");
  await page
    .getByRole("link", { name: copyText("albums.invite_members_of", { name: album }) })
    .click();
  const row = page.locator("li[data-member-key]").filter({ hasText: name });
  await expect(
    row.locator("[data-member-photos]"),
    `${step} · ${phone}'s phone: ${name}'s row`,
  ).toHaveText(text, { timeout: 60_000 });
}

test("after Ada hands her three photos to Ben, his row says he has them in full on Ben's and Cy's phones before anyone opens one", async ({
  instancePages,
  instances,
}) => {
  test.setTimeout(420_000);
  const [a, b, c] = instancePages;
  const stamp = Date.now().toString(36);
  const album = `Handover full ${stamp}`; // not copy
  const FILES = ["handover-full-1.png", "handover-full-2.png", "handover-full-3.png"];
  const beforeNames = [];
  try {
    await skipIntro([a, b, c]);
    for (const [i, page] of instancePages.slice(0, 3).entries())
      beforeNames[i] = await setName(page, NAMES[i]);

    await createAlbum(a, album, FILES[0], 130);
    await addPhoto(a, FILES[1], 131);
    await addPhoto(a, FILES[2], 132);
    const link = await copyInviteLink(a);
    const wants = words("album.wants_to_join", { folderName: album });

    await askToJoin(b, link, album);
    await expect(a.getByText(wants)).toBeVisible({ timeout: 60_000 });
    await a
      .getByRole("button", { name: words("album.accept_as_collaborator"), exact: true })
      .click();
    await expect(b).toHaveURL(/\/albums\/[^/]+$/, { timeout: 60_000 });

    await askToJoin(c, link, album);
    await expect(a.getByText(wants)).toBeVisible({ timeout: 60_000 });
    await a.getByRole("button", { name: words("album.accept_as_viewer"), exact: true }).click();
    await expect(c).toHaveURL(/\/albums\/[^/]+$/, { timeout: 60_000 });
    const cyPath = new URL(c.url()).pathname;

    // Previews only: never click View before the rows are read, opening a photo records it and hides the bug.
    for (const page of [b, c]) {
      for (const file of FILES) await expectLoaded(page, file);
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
          return (await res.json()).folders.some((f) => f.id === id);
        },
        { message: "the album leaves Ada's phone", timeout: 90_000, intervals: [200] },
      )
      .toBe(false);

    const full = words("members.n_in_full", { n: 3 });
    await expectRowPhotos(b, album, "after, nobody opened", "Ben", "Ben", full);
    await expectRowPhotos(c, album, "after, nobody opened", "Cy", "Ben", full);

    await pausePhone(instances[0]);
    await c.goto(cyPath);
    await expectHoldersLine(
      c,
      "Ada off",
      "Cy",
      FILES[0],
      words("holders.on_and_your_phone", { names: "Ben's" }),
    );
  } finally {
    resumeAll();
    await leaveAlbum(c, album, instances[2]);
    for (const [i, page] of instancePages.slice(0, 3).entries()) {
      if (beforeNames[i]) await setName(page, beforeNames[i]);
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
    for (const [i, page] of instancePages.slice(0, 3).entries())
      beforeNames[i] = await setName(page, NAMES[i]);

    await createAlbum(a, album, "old-link-ada.png", 94);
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
    await askToJoin(b, linkLive, album);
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
          return (await res.json()).folders.some((f) => f.id === id);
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
    await askToJoin(c, linkLive, album);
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
    await expectLoaded(c, "old-link-ada.png");
  } finally {
    resumeAll();
    await leaveAlbum(c, album, instances[2]);
    for (const [i, page] of instancePages.slice(0, 3).entries()) {
      if (beforeNames[i]) await setName(page, beforeNames[i]);
    }
  }
});

async function roleIn(page, instance, path) {
  const res = await page.context().request.get(new URL("/__state", instance.url).href);
  return (await res.json()).folders.find((f) => f.id === path?.split("/").pop())?.role;
}

async function handTo(page, instance, album, name) {
  await page.goto("/sharing");
  await page
    .getByRole("link", { name: copyText("albums.invite_members_of", { name: album }) })
    .click();
  const { pathname } = new URL(page.url());
  const row = page.locator("li[data-member-key]").filter({ hasText: name });
  await expect(row.getByText(words("member.role_collaborator"))).toBeVisible({ timeout: 60_000 });
  await row
    .getByRole("button", { name: words("album.hand_over_to", { album, name }), exact: true })
    .click();
  await page.getByRole("button", { name: words("album.hand_over_confirm"), exact: true }).click();
  await expect
    .poll(() => roleIn(page, instance, pathname), {
      message: `the album leaves ${instance.url}`,
      timeout: 90_000,
      intervals: [200],
    })
    .toBeUndefined();
}

async function expectFullPhoto(page, file) {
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
  const beforeNames = [];
  const paths = {};
  try {
    await skipIntro([a, b, c, d]);
    for (const [i, page] of instancePages.entries()) beforeNames[i] = await setName(page, NAMES[i]);

    await createAlbum(a, album, "twice-ada.png", 97);
    paths.Ada = new URL(a.url()).pathname;
    const link = await copyInviteLink(a);
    for (const [page, name] of [
      [b, "Ben"],
      [c, "Cy"],
      [d, "Dee"],
    ]) {
      await askToJoin(page, link, album);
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
    await addPhoto(b, "twice-ben.png", 98);
    for (const [page, name] of [
      [c, "Cy"],
      [d, "Dee"],
    ]) {
      await page.goto(paths[name]);
      await expectLoaded(page, "twice-ada.png");
      await expectLoaded(page, "twice-ben.png");
    }

    await handTo(a, instances[0], album, "Ben");
    await pausePhone(instances[0]);
    await handTo(b, instances[1], album, "Cy");
    await pausePhone(instances[1]);

    for (const [page, name] of [
      [d, "Dee"],
      [c, "Cy"],
    ]) {
      await page.goto(paths[name]);
      await expectFullPhoto(page, "twice-ada.png");
      await expectFullPhoto(page, "twice-ben.png");
    }

    await d.goto(paths.Dee);
    await addPhoto(d, "twice-dee.png", 99);
    await c.goto(paths.Cy);
    await expectLoaded(c, "twice-dee.png");
    await addPhoto(c, "twice-cy.png", 100);
    await d.goto(paths.Dee);
    await expectLoaded(d, "twice-cy.png");
  } finally {
    resumeAll();
    // Each step has its own try/catch: a cleanup failure must not hide the body's error.
    const attempt = async (what, step) => {
      try {
        await step();
      } catch (e) {
        console.log(`twice cleanup, ${what}: ${String(e).split("\n")[0]}`);
      }
    };
    for (const [page, instance, who] of [
      [b, instances[1], "Ben"],
      [c, instances[2], "Cy"],
      [d, instances[3], "Dee"],
    ]) {
      await attempt(`${who} leaves`, async () => {
        if ((await roleIn(page, instance, paths[who])) === "member")
          await leaveAlbum(page, album, instance);
      });
    }
    for (const [page, instance, who] of [
      [a, instances[0], "Ada"],
      [b, instances[1], "Ben"],
      [c, instances[2], "Cy"],
    ]) {
      await attempt(`${who} deletes`, async () => {
        if ((await roleIn(page, instance, paths[who])) !== "creator") return;
        await page.goto("/sharing");
        await page
          .getByRole("link", { name: copyText("albums.invite_members_of", { name: album }) })
          .click();
        await page.getByRole("button", { name: copyText("album.more_options") }).click();
        await page.getByRole("menuitem", { name: words("album.delete_album") }).click();
        await page.getByRole("button", { name: words("album.delete_album"), exact: true }).click();
        await expect
          .poll(() => roleIn(page, instance, paths[who]), { timeout: 30_000 })
          .toBeUndefined();
      });
    }
    for (const [i, page] of instancePages.entries()) {
      if (beforeNames[i]) await attempt(`name ${i}`, () => setName(page, beforeNames[i]));
    }
  }
});
