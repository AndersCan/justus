/** What the phones that stay refuse after a Remove, asked for below the screen, and what goes on between them. */
import { randomBytes } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { afterEach, expect, it } from "vite-plus/test";
import { type AlbumCores, changedApp, closeChangedApps, coresIn } from "./changed-app.ts";
import { addPhoto, letIn, ok } from "./p2p-old-drives.helpers.ts";
import type { Peer } from "./p2p-scenarios.ts";
import { eventually, openWithHeldKey } from "./real-peers.ts";
import { albumOfThree, closeAlbums, joinAlbum, keyOf, namesOn, untilLists } from "./video-album.ts";

afterEach(async () => {
  await closeChangedApps();
  await closeAlbums();
});

/** How long an asking phone must get nothing. The same app gets everything within a second when it is let. */
const QUIET_MS = 6_000;

type ChangedApp = Awaited<ReturnType<typeof changedApp>>;

function pause(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/** The drives of the album: the Admin's, Ben's and Cy's. */
async function albumDrives(admin: Peer): Promise<string[]> {
  const { folders } = await admin.store.folders();
  const [ben, cy] = [await keyOf(admin, "Ben"), await keyOf(admin, "Cy")];
  return [folders[0]?.shareKey ?? "", ben, cy];
}

/** Resolves once `peer` settled who the app is: a proven identity, or none. */
function untilMet(peer: Peer, options: { app: ChangedApp; from: number; isSilent?: boolean }) {
  const { app, from, isSilent = false } = options;
  return eventually(
    async () =>
      peer.events.slice(from).some(({ event, fields }) => {
        const identity = isSilent ? undefined : app.identity.slice(0, 8);
        return event === "identity.proven" && fields.identity === identity;
      }),
    (isMet) => isMet,
    `${peer.name} settles who the changed app is`,
    30_000,
  );
}

function untilHeard(peer: Peer): Promise<unknown> {
  return eventually(
    () => peer.store.folders(),
    ({ folders }) => folders[0]?.notice?.kind === "removed",
    `${peer.name} hears it`,
  );
}

function isOut(peer: Peer): boolean {
  return peer.events.some(({ event, fields }) => event === "note.kept" && fields.state === "out");
}

/** Albums the phone left whose Admin has not seen it yet, as saved. */
async function leavesWaiting(peer: Peer): Promise<number> {
  const saved = JSON.parse(await readFile(join(peer.storageDir, "justus.json"), "utf8"));
  return saved.gone.length;
}

function folderIdOf(peer: Peer): Promise<string> {
  return peer.store.folders().then(({ folders }) => folders[0]?.id ?? "");
}

it("a removed phone gets no block of the album any more, from nobody", async () => {
  const { net, admin, joiner: ben, third: cy, folderId, joinerFolderId } = await albumOfThree();
  await addPhoto(ben, joinerFolderId, "b1.jpg", 20);
  for (const peer of [admin, ben, cy]) await untilLists(peer, ["a.jpg", "b1.jpg"]);
  const drives = await albumDrives(admin);
  const [shareKey = "", benKey = ""] = drives;

  await ok(admin.store.removeMember(folderId, await keyOf(admin, "Cy")));
  await untilHeard(cy);
  await eventually(
    async () => isOut(ben),
    (out) => out,
    "Ben hears it",
  );

  // Cy's own phone, still on, asked through its store.
  const held = await Promise.all(
    [shareKey, benKey].map((key) => ok(openWithHeldKey(cy, { key, timeoutMs: 5_000 }) as never)),
  );
  const before = (held as { version: number }[]).map(({ version }) => version);
  await addPhoto(admin, folderId, "a2.jpg", 40);
  await addPhoto(ben, joinerFolderId, "b2.jpg", 50);
  for (const peer of [admin, ben]) {
    await untilLists(peer, ["a.jpg", "a2.jpg", "b1.jpg", "b2.jpg"]);
  }
  await pause(QUIET_MS);
  expect((held as { version: number }[]).map(({ version }) => version)).toEqual(before);

  // The same person with a changed app and every key: Ada and Ben are both on.
  await cy.stop();
  const cores: AlbumCores[] = await coresIn({ storageDir: cy.storageDir, driveKeys: drives });
  const from = [admin.events.length, ben.events.length];
  const app = await changedApp({ net, cores, identityDir: cy.storageDir });
  await untilMet(admin, { app, from: from[0] ?? 0 });
  await untilMet(ben, { app, from: from[1] ?? 0 });
  await pause(QUIET_MS);
  expect(await app.blocks()).toEqual({});

  // Only Ben is on.
  await admin.stop();
  await addPhoto(ben, joinerFolderId, "b3.jpg", 60);
  await pause(QUIET_MS);
  expect(app.connections()).toBeGreaterThan(0);
  expect(await app.blocks()).toEqual({});
}, 240_000);

it.each([
  { who: "a new identity", isSilent: false },
  { who: "no proof of who it is", isSilent: true },
])(
  "an app with every key and $who gets nothing",
  async ({ isSilent }) => {
    const { net, admin, joiner: ben, third: cy, folderId, joinerFolderId } = await albumOfThree();
    await addPhoto(ben, joinerFolderId, "b1.jpg", 20);
    await untilLists(cy, ["a.jpg", "b1.jpg"]);
    const drives = await albumDrives(admin);
    await ok(admin.store.removeMember(folderId, await keyOf(admin, "Cy")));
    await untilHeard(cy);
    await cy.stop();
    const cores = await coresIn({ storageDir: cy.storageDir, driveKeys: drives });
    await eventually(
      () => ben.store.status(),
      ({ members }) =>
        members.every(
          ({ name, admin: isAdmin }: { name: string; admin?: boolean }) =>
            isAdmin || name === "Ben",
        ),
      "Ben lists Cy no more",
    );
    await pause(3_000);

    const from = [admin.events.length, ben.events.length];
    const app = await changedApp({ net, cores, isSilent });
    await untilMet(admin, { app, from: from[0] ?? 0, isSilent });
    await untilMet(ben, { app, from: from[1] ?? 0, isSilent });
    await pause(QUIET_MS);
    expect(await app.blocks()).toEqual({});
  },
  240_000,
);

/** Cy is removed, and what the phones that stay got since is not on Cy's phone. */
async function albumWithoutCy() {
  const { net, admin, joiner: ben, third: cy, folderId, joinerFolderId } = await albumOfThree();
  const { peer: dee, folderId: deeFolder } = await joinAlbum({ net, admin, name: "Dee" });
  await addPhoto(dee, deeFolder, "d1.jpg", 20);
  await addPhoto(ben, joinerFolderId, "b1.jpg", 25);
  const before = ["a.jpg", "b1.jpg", "d1.jpg"];
  for (const peer of [admin, ben, cy, dee]) await untilLists(peer, before);
  const { folders } = await admin.store.folders();
  const benKey = await keyOf(admin, "Ben");
  const drives = [folders[0]?.shareKey ?? "", benKey, await keyOf(admin, "Dee")];
  await ok(admin.store.removeMember(folderId, await keyOf(admin, "Cy")));
  for (const peer of [ben, dee]) {
    await eventually(
      () => peer.store.status(),
      ({ members }) => members.length === 3,
      `${peer.name} lists Cy no more`,
    );
  }
  await cy.stop();
  const cores = await coresIn({ storageDir: cy.storageDir, driveKeys: drives });
  await addPhoto(dee, deeFolder, "d2.jpg", 40);
  for (const peer of [admin, ben]) await untilLists(peer, [...before, "d2.jpg"]);
  return { net, admin, ben, dee, benKey, folderId, joinerFolderId, cores };
}

it.each(["Ada", "Ben"])(
  "after a restart of %s, who stays, an app with every key and a new identity gets nothing",
  async (name) => {
    const { net, admin, ben, dee, cores } = await albumWithoutCy();
    await Promise.all([admin.stop(), ben.stop(), dee.stop()]);

    // The app is there first, so it asks while the phone knows least.
    const app = await changedApp({ net, cores });
    const phone = await net.peer(name, (name === "Ben" ? ben : admin).storageDir);
    await untilMet(phone, { app, from: 0 });
    await pause(QUIET_MS);
    expect(app.connections()).toBeGreaterThan(0);
    expect(await app.blocks()).toEqual({});
  },
  240_000,
);

it.each([
  { who: "a new identity", isSilent: false, isRestarted: false },
  { who: "no proof of who it is", isSilent: true, isRestarted: false },
  { who: "a new identity after a restart", isSilent: false, isRestarted: true },
])(
  "an app with every key and $who gets nothing from a phone that left",
  async ({ isSilent, isRestarted }) => {
    const { net, admin, ben, dee, joinerFolderId, cores } = await albumWithoutCy();
    await Promise.all([admin.stop(), dee.stop()]);
    const app = await changedApp({ net, cores, isSilent });
    await untilMet(ben, { app, from: 0, isSilent });
    await ok(ben.store.leaveAlbum(joinerFolderId));
    if (isRestarted) {
      await pause(1_000);
      await ben.stop();
      const again = await net.peer("Ben", ben.storageDir);
      await untilMet(again, { app, from: 0 });
    }
    await pause(QUIET_MS);
    expect(app.connections()).toBeGreaterThan(0);
    expect(await app.blocks()).toEqual({});
  },
  240_000,
);

it.each([
  { who: "a new identity", isSilent: false },
  { who: "no proof of who it is", isSilent: true },
])(
  "an app with every key and $who gets nothing once the Admin saw that somebody left, also after a restart of everybody",
  async ({ isSilent }) => {
    const { net, admin, ben, dee, joinerFolderId, cores } = await albumWithoutCy();
    await dee.stop();
    const app = await changedApp({ net, cores, isSilent });
    await untilMet(ben, { app, from: 0, isSilent });
    await ok(ben.store.leaveAlbum(joinerFolderId));
    await eventually(
      () => leavesWaiting(ben),
      (count) => count === 0,
      "Ben's phone hears that Ada saw it",
    );
    await pause(QUIET_MS);
    expect(app.connections()).toBeGreaterThan(0);
    expect(await app.blocks()).toEqual({});

    await Promise.all([admin.stop(), ben.stop()]);
    const [ada, deeAgain] = await Promise.all(
      [admin, dee, ben].map(({ name, storageDir }) => net.peer(name, storageDir)),
    );
    // Ben's phone has nothing in common with the app any more, so they need not meet.
    for (const met of [ada, deeAgain]) {
      if (met) await untilMet(met, { app, from: 0, isSilent });
    }
    await pause(QUIET_MS);
    expect(await app.blocks()).toEqual({});
  },
  240_000,
);

it("an app with every key and a new identity gets nothing from a phone that was removed too", async () => {
  const { net, admin, ben, dee, benKey, folderId, cores } = await albumWithoutCy();
  await ok(admin.store.removeMember(folderId, benKey));
  await untilHeard(ben);
  await Promise.all([admin.stop(), ben.stop(), dee.stop()]);
  const app = await changedApp({ net, cores });
  const again = await net.peer("Ben", ben.storageDir);
  await untilMet(again, { app, from: 0 });
  await pause(QUIET_MS);
  expect(app.connections()).toBeGreaterThan(0);
  expect(await app.blocks()).toEqual({});
}, 240_000);

it("the people who stay go on getting each other's photos, also after a restart of both", async () => {
  const album = await albumOfThree();
  const { net, folderId, joinerFolderId } = album;
  let { admin, joiner: ben } = album;
  await ok(admin.store.removeMember(folderId, await keyOf(admin, "Cy")));
  await addPhoto(admin, folderId, "a2.jpg", 40);
  await addPhoto(ben, joinerFolderId, "b1.jpg", 50);
  for (const peer of [admin, ben]) await untilLists(peer, ["a.jpg", "a2.jpg", "b1.jpg"]);

  await Promise.all([admin.stop(), ben.stop()]);
  admin = await net.peer("Ada", admin.storageDir);
  ben = await net.peer("Ben", ben.storageDir);
  await addPhoto(admin, folderId, "a3.jpg", 60);
  await addPhoto(ben, joinerFolderId, "b2.jpg", 70);
  const everything = ["a.jpg", "a2.jpg", "a3.jpg", "b1.jpg", "b2.jpg"];
  for (const peer of [admin, ben]) await untilLists(peer, everything);
}, 240_000);

it("a Remove that Ben hears of cuts what the removed phone is getting from him", async () => {
  const { net, admin, joiner: ben, third: cy, folderId, joinerFolderId } = await albumOfThree();
  await addPhoto(ben, joinerFolderId, "b1.jpg", 20);
  await untilLists(cy, ["a.jpg", "b1.jpg"]);
  const cyKey = await keyOf(admin, "Cy");
  const benKey = await keyOf(admin, "Ben");
  // Cy can have b1.jpg from Ada, before Ben knows who he is: Ben would then refuse the app below too.
  await eventually(
    async () =>
      ben.answers.some(
        ({ identity, drive, isServed }) =>
          isServed && drive === benKey && identity === cy.store.identity(),
      ),
    (isServed) => isServed,
    "Ben gives Cy his drive",
  );
  await cy.stop();
  const cores = await coresIn({ storageDir: cy.storageDir, driveKeys: [benKey] });

  // 12 MB is some 190 blocks: at one each 200 ms they last longer than the wait for Ben to hear it.
  const cache = join(ben.storageDir, "cache");
  mkdirSync(cache, { recursive: true });
  const big = join(cache, "big.jpg");
  const thumb = join(cache, "big-thumb.jpg");
  writeFileSync(big, randomBytes(12 * 1024 * 1024));
  writeFileSync(thumb, randomBytes(8));
  await ok(ben.store.add(big, "big.jpg", joinerFolderId, { thumb }));

  const { swarmKey } = ben.store.debugState() as { swarmKey: string };
  const app = await changedApp({
    net,
    cores,
    identityDir: cy.storageDir,
    onlyWith: swarmKey,
    pauseMs: 200,
  });
  const files = `${benKey.slice(0, 8)} files`;
  const countNow = async () => (await app.blocks())[files] ?? 0;
  await eventually(countNow, (count) => count >= 5, "the transfer runs");

  await ok(admin.store.removeMember(folderId, cyKey));
  await eventually(
    async () => isOut(ben),
    (out) => out,
    "Ben hears it",
  );
  // The answers settle for up to two seconds before a connection is closed.
  await pause(2_500);
  const cut = await countNow();
  expect(cut).toBeLessThan(150);
  await pause(QUIET_MS);
  expect(await countNow()).toBe(cut);
}, 240_000);

it("two members who only met the Admin get each other's photos with the Admin's phone off", async () => {
  const { net, admin, joiner, third } = await albumOfThree();
  await untilLists(joiner, ["a.jpg"]);
  await joiner.stop();
  const { peer, folderId: deeFolderId } = await joinAlbum({ net, admin, name: "Dee" });
  await untilLists(peer, ["a.jpg"]);
  await peer.stop();

  // Ben hears from Ada that Dee is in the album, never from Dee.
  let ben = await net.peer("Ben", joiner.storageDir);
  await eventually(
    () => ben.store.status(),
    ({ members }) => members.length === 4,
    "Ben lists Dee",
  );
  await ben.stop();
  await third.stop();
  await admin.stop();

  ben = await net.peer("Ben", joiner.storageDir);
  const dee = await net.peer("Dee", peer.storageDir);
  await addPhoto(dee, deeFolderId, "d1.jpg", 40);
  await addPhoto(ben, await folderIdOf(ben), "b1.jpg", 50);
  for (const phone of [ben, dee]) await untilLists(phone, ["a.jpg", "b1.jpg", "d1.jpg"]);
}, 240_000);

it("a Remove from one of two shared albums leaves the other one going", async () => {
  const { admin, third: cy, folderId, thirdFolderId } = await albumOfThree();
  const cyKey = await keyOf(admin, "Cy");
  const { folder } = await ok(admin.store.createFolder("Second"));
  await letIn(admin, cy, folder.id, folder.invite?.code ?? "");
  const { folders } = await eventually(
    () => cy.store.folders(),
    (found) => found.folders.some((f) => f.shareKey === folder.shareKey && f.role === "member"),
    "Cy in the second album",
  );
  const cySecond = folders.find((f) => f.shareKey === folder.shareKey)?.id ?? "";

  await ok(admin.store.removeMember(folderId, cyKey));
  await eventually(
    () => cy.store.folders(),
    (found) => found.folders.find((f) => f.id === thirdFolderId)?.notice?.kind === "removed",
    "Cy hears it",
  );

  await addPhoto(admin, folderId, "first.jpg", 40);
  await addPhoto(admin, folder.id, "second.jpg", 50);
  await addPhoto(cy, cySecond, "cy.jpg", 60);
  await untilLists(admin, ["a.jpg", "cy.jpg", "first.jpg", "second.jpg"]);
  await eventually(
    () => namesOn(cy),
    (names) => names.includes("second.jpg"),
    "Cy gets the second album's new photo",
  );
  await pause(QUIET_MS);
  expect(await namesOn(cy)).not.toContain("first.jpg");
}, 240_000);
