/** The update from v0.6.0, on data that v0.6.0 itself wrote. */
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import Corestore from "corestore";
import Hyperdrive from "hyperdrive";
import { afterEach, beforeEach, describe, expect, it } from "vite-plus/test";
import { changedApp, closeChangedApps, coresIn } from "./changed-app.ts";
import { startOld, unpackOld } from "./old-data.helpers.ts";
import { addPhoto, letIn, ok, open } from "./p2p-old-drives.helpers.ts";
import type { Peer } from "./p2p-scenarios.ts";
import { eventually, type Net, realNet } from "./real-peers.ts";
import { keyOf } from "./video-album.ts";

/** Cy's identity in the `deleted` data. */
const CY = "19feab25d5683d232f239e43401de7f96995841cb1fcae3773124a6a979dc18b";
/** Ben's identity in the `removed` data. */
const BEN = "9e9acf1af7197a3880eaf4aa0688419fc0bde49b425abd6170e83912864961b2";
/** How long an asking phone must get nothing. Somebody in the album gets everything within a second. */
const QUIET_MS = 6_000;
const FIRST_PHOTOS = ["ada.jpg", "ben.jpg", "cy.jpg"];

let net: Net;
beforeEach(async () => {
  net = await realNet();
});
afterEach(async () => {
  await closeChangedApps();
  await net.destroy();
});

async function shownAlbums(peer: Peer) {
  const { folders } = await peer.store.folders();
  return folders;
}

async function sees(peer: Peer, names: string[]) {
  await eventually(
    () => peer.store.list({ all: true }),
    (photos) => names.every((name) => photos.some((photo) => photo.name === name)),
    `${peer.name} sees ${names.join()}`,
    30_000,
  );
}

function savedGone(peer: Peer): { people?: string[] }[] {
  return JSON.parse(readFileSync(join(peer.storageDir, "justus.json"), "utf8")).gone;
}

async function isToldOfTheDelete(peer: Peer) {
  const { deleted } = await eventually(
    () => peer.store.folders(),
    ({ folders }) => folders.length === 0,
    `${peer.name} hears that the album is deleted`,
    30_000,
  );
  expect(deleted.map(({ name }) => name)).toEqual(["Trip"]);
}

async function isToldOfTheRemove(peer: Peer) {
  await eventually(
    () => peer.store.folders(),
    ({ folders }) => folders[0]?.notice?.kind === "removed",
    `${peer.name} hears of the Remove`,
    30_000,
  );
}

function savedAlbum(peer: Pick<Peer, "storageDir">) {
  return JSON.parse(readFileSync(join(peer.storageDir, "justus.json"), "utf8")).folders[0];
}

/** What the newest note on this phone says about `identity`. */
function noteAbout(peer: Peer, identity: string): string | undefined {
  return savedAlbum(peer)?.notes?.[identity]?.state;
}

async function namesOn(peer: Peer): Promise<string[]> {
  return (await peer.store.list({ all: true })).map(({ name }) => name).toSorted();
}

/** How many photos of these drives open on this phone, which fetches those it does not have. */
async function photosHere(peer: Peer, driveKeys: readonly string[]): Promise<number> {
  let count = 0;
  const albumKey = Buffer.from(savedAlbum(peer).albumKeys[0].key, "hex");
  for (const key of driveKeys) {
    const drive = await open(peer, { key, albumKey });
    for await (const { path } of drive.list("/photos")) {
      if ((await drive.readBytes(path)) !== undefined) count += 1;
    }
  }
  return count;
}

interface ForgetHolderOptions {
  drive: string;
  /** The storage of the phone that made it. */
  theirDir: string;
}

/** As v0.6.0 left the Admin's phone, with a drive that has no file that says whose it is. */
async function forgetHolder(storageDir: string, options: ForgetHolderOptions): Promise<void> {
  const file = join(storageDir, "justus.json");
  const saved = JSON.parse(readFileSync(file, "utf8"));
  for (const field of ["areHoldersKnown", "holders", "standings", "notes"]) {
    delete saved.folders[0][field];
  }
  writeFileSync(file, JSON.stringify(saved));
  const encryptionKey = Buffer.from(saved.folders[0].albumKeys[0].key, "hex");
  const [theirs, own] = [options.theirDir, storageDir].map((dir) => {
    const store = new Corestore(join(dir, "corestore"));
    const drive: any = new Hyperdrive(store, Buffer.from(options.drive, "hex"), { encryptionKey });
    return { store, drive };
  });
  await Promise.all([theirs!.drive.ready(), own!.drive.ready()]);
  await theirs!.drive.del("/device.json");
  const stream = theirs!.store.replicate(true);
  stream.pipe(own!.store.replicate(false)).pipe(stream);
  const { length } = theirs!.drive.core;
  await own!.drive.core.download({ start: 0, end: length }).done();
  expect(own!.drive.version).toBe(theirs!.drive.version);
  stream.destroy();
  await Promise.all([theirs!.store.close(), own!.store.close()]);
}

async function newLink(admin: Peer, albumId: string): Promise<string> {
  await ok(admin.store.saveInviteLink(albumId, Date.now() + 86_400_000));
  return (await shownAlbums(admin))[0].invite!.code;
}

describe("an album from v0.6.0", { timeout: 120_000 }, () => {
  it("goes on for everybody, with the photos from before and new ones", async () => {
    const people: Peer[] = [];
    for (const name of ["Ada", "Ben", "Cy"])
      people.push(await startOld(net, { state: "normal", name }));
    for (const [index, peer] of people.entries()) {
      const [album] = await shownAlbums(peer);
      expect(album?.name).toBe("Trip");
      await addPhoto(peer, album.id, `new-${peer.name}.jpg`, 100 + 20 * index);
    }
    const added = people.map(({ name }) => `new-${name}.jpg`);
    for (const peer of people) await sees(peer, [...FIRST_PHOTOS, ...added]);
  });

  it("is gone for somebody who was off when the Admin deleted it", async () => {
    await startOld(net, { state: "deleted", name: "Ada" });
    await isToldOfTheDelete(await startOld(net, { state: "deleted", name: "Cy" }));
  });

  it("is gone too when only a member who has heard of the delete is on", async () => {
    await startOld(net, { state: "deleted", name: "Ben" });
    await isToldOfTheDelete(await startOld(net, { state: "deleted", name: "Cy" }));
  });

  it("looks up once who was in a deleted album, on the Admin's phone and on a member's", async () => {
    for (const name of ["Ada", "Ben"]) {
      const first = await startOld(net, { state: "deleted", name });
      await eventually(
        async () => savedGone(first)[0].people ?? [],
        (people) => people.includes(CY),
        `${name}'s phone knows Cy`,
      );
      await first.stop();
      const again = await net.peer(name, first.storageDir);
      await again.store.folders();
      expect(savedGone(again)[0].people).toContain(CY);
      expect(again.events.filter(({ event }) => event === "gone.people")).toEqual([]);
      await again.stop();
    }
  });

  it("lets go of somebody who left while the Admin was off", async () => {
    const cy = await startOld(net, { state: "left", name: "Cy" });
    const ada = await startOld(net, { state: "left", name: "Ada" });
    await eventually(
      () => ada.store.status(),
      ({ members }) => !JSON.stringify(members).includes('"Cy"'),
      "Ada sees that Cy left",
      30_000,
    );
    await eventually(
      async () => savedGone(cy),
      (gone) => gone.length === 0,
      "Cy's phone is done with the album",
      30_000,
    );
  });

  it.each(["was removed", "stayed"])(
    "gives nothing to somebody who %s while they were off, as the album got a new key then, and lets them in with a new link",
    async (how) => {
      const dir = unpackOld({ state: "removed", name: "Ada" });
      const file = join(dir, "justus.json");
      const saved = JSON.parse(readFileSync(file, "utf8"));
      const [album] = saved.folders;
      if (how === "stayed") {
        // As it is saved when somebody else was removed: Ben is still in it, and did not hear of the new key.
        delete album.removals;
        album.moving = { [BEN]: { key: "ab".repeat(32), name: "Ben", role: "member" } };
        writeFileSync(file, JSON.stringify(saved));
      }
      const ada = await net.peer("Ada", dir);
      const cy = await startOld(net, { state: "removed", name: "Cy" });
      const ben = await startOld(net, { state: "removed", name: "Ben" });
      const [{ id, invite, shareKey }] = await shownAlbums(ada);
      await addPhoto(ada, id, "new-ada.jpg", 100);
      await sees(cy, ["new-ada.jpg"]);
      await new Promise((resolve) => setTimeout(resolve, QUIET_MS));
      expect(await namesOn(ben)).toContain("ben.jpg");
      expect(await namesOn(ben)).not.toContain("new-ada.jpg");

      const code = how === "stayed" ? invite!.code : await newLink(ada, id);
      await letIn(ada, ben, id, code);
      const joined = await eventually(
        async () => (await shownAlbums(ben)).find((one) => one.shareKey === shareKey),
        (one) => one?.role === "member",
        "Ben is in the album",
        30_000,
      );
      await addPhoto(ben, joined!.id, "back.jpg", 160);
      await sees(ben, ["new-ada.jpg"]);
      for (const peer of [ada, cy]) await sees(peer, ["back.jpg"]);
    },
  );

  it("takes a drive nobody can name off the lists, and nobody gives its holder the album or loses a photo", async () => {
    const met = await Promise.all(
      ["Ada", "Ben", "Cy"].map((name) => startOld(net, { state: "normal", name })),
    );
    const cyDrive = await keyOf(met[0], "Cy");
    const { shareKey } = savedAlbum(met[0]);
    const drives = [shareKey, await keyOf(met[0], "Ben"), cyDrive];
    for (const peer of met) {
      await sees(peer, FIRST_PHOTOS);
      await eventually(
        () => photosHere(peer, drives),
        (count) => count === 3,
        `${peer.name} has each photo`,
        30_000,
      );
    }
    for (const peer of met) await peer.stop();
    await forgetHolder(met[0].storageDir, { drive: cyDrive, theirDir: met[2].storageDir });

    const ada = await net.peer("Ada", met[0].storageDir);
    await eventually(
      async () => savedAlbum(ada).areHoldersKnown,
      (isDone) => isDone === true,
      "Ada's phone looked whose the drives are",
      30_000,
    );
    const ben = await net.peer("Ben", met[1].storageDir);
    const cy = await net.peer("Cy", met[2].storageDir);
    await isToldOfTheRemove(cy);
    const cyId = cy.store.identity()!;
    await eventually(
      async () => noteAbout(ben, cyId),
      (state) => state === "out",
      "Ben's phone holds the note",
      30_000,
    );
    for (const peer of [ada, ben]) await sees(peer, FIRST_PHOTOS);
    for (const peer of [ada, ben, cy]) expect(await photosHere(peer, drives)).toBe(3);
    const [{ id, invite }] = await shownAlbums(ada);
    await addPhoto(ada, id, "new-ada.jpg", 100);
    await addPhoto(ben, (await shownAlbums(ben))[0].id, "new-ben.jpg", 120);
    const all = [...FIRST_PHOTOS, "new-ada.jpg", "new-ben.jpg"];
    for (const peer of [ada, ben]) await sees(peer, all);
    await new Promise((resolve) => setTimeout(resolve, QUIET_MS));
    // The page of somebody who is out shows what they opened there: only their own here.
    expect(await namesOn(cy)).toEqual(["cy.jpg"]);

    const cyKey = await letIn(ada, cy, id, invite!.code);
    for (const peer of [ada, ben, cy]) {
      await eventually(
        () => namesOn(peer),
        (names) => names.join() === all.join(),
        `${peer.name} shows each photo once`,
        30_000,
      );
    }
    await ok(ada.store.removeMember(id, cyKey));
    await isToldOfTheRemove(cy);
    await addPhoto(ben, (await shownAlbums(ben))[0].id, "last.jpg", 140);
    await sees(ada, ["last.jpg"]);
    expect((await shownAlbums(ben))[0].notice).toBeUndefined();
  });

  it.each(["leaves", "is removed"])(
    "nobody serves somebody who %s, also not with an app that asks on, and everybody else stays in",
    async (how) => {
      const [ada, ben, cy] = await Promise.all(
        ["Ada", "Ben", "Cy"].map((name) => startOld(net, { state: "normal", name })),
      );
      for (const peer of [ada, ben, cy]) await sees(peer, FIRST_PHOTOS);
      const cyId = cy.store.identity()!;
      const [{ id, shareKey }] = await shownAlbums(ada);
      const drives = [shareKey, await keyOf(ada, "Ben"), await keyOf(ada, "Cy")];
      if (how === "leaves") await ok(cy.store.leaveAlbum((await shownAlbums(cy))[0].id));
      else await ok(ada.store.removeMember(id, drives[2]));
      await eventually(
        async () => noteAbout(ben, cyId),
        (state) => state === "out",
        "Ben's phone holds the note",
        30_000,
      );
      await cy.stop();
      const cores = await coresIn({
        storageDir: unpackOld({ state: "normal", name: "Cy" }),
        driveKeys: drives,
      });
      const app = await changedApp({
        net,
        cores,
        identityDir: unpackOld({ state: "normal", name: "Cy" }),
      });
      expect(app.identity).toBe(cyId);
      await eventually(
        async () => app.connections(),
        (count) => count > 1,
        "the changed app meets both",
        30_000,
      );
      await addPhoto(ada, id, "new-ada.jpg", 100);
      await addPhoto(ben, (await shownAlbums(ben))[0].id, "new-ben.jpg", 120);
      for (const peer of [ada, ben]) await sees(peer, ["new-ada.jpg", "new-ben.jpg"]);
      await new Promise((resolve) => setTimeout(resolve, QUIET_MS));
      expect(await app.blocks()).toEqual({});
    },
  );
});
