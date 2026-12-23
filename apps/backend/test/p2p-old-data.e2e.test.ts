/** The update from v0.6.0, on data that v0.6.0 itself wrote. */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vite-plus/test";
import { startOld } from "./old-data.helpers.ts";
import { addPhoto } from "./p2p-old-drives.helpers.ts";
import type { Peer } from "./p2p-scenarios.ts";
import { eventually, type Net, realNet } from "./real-peers.ts";

/** Cy's identity in the `deleted` data. */
const CY = "19feab25d5683d232f239e43401de7f96995841cb1fcae3773124a6a979dc18b";
/** Ben's identity in the `removed` data. */
const BEN = "9e9acf1af7197a3880eaf4aa0688419fc0bde49b425abd6170e83912864961b2";
const FIRST_PHOTOS = ["ada.jpg", "ben.jpg", "cy.jpg"];

let net: Net;
beforeEach(async () => {
  net = await realNet();
});
afterEach(() => net.destroy());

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

/** What the newest note on this phone says about `identity`. */
function noteAbout(peer: Peer, identity: string): string | undefined {
  const saved = JSON.parse(readFileSync(join(peer.storageDir, "justus.json"), "utf8"));
  return saved.folders[0]?.notes?.[identity]?.state;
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

  it("tells somebody who was off when the Admin removed them", async () => {
    await startOld(net, { state: "removed", name: "Ada" });
    await isToldOfTheRemove(await startOld(net, { state: "removed", name: "Ben" }));
  });

  it("tells them too when only a member is on, once the Admin's updated phone was on", async () => {
    const cy = await startOld(net, { state: "removed", name: "Cy" });
    const ada = await startOld(net, { state: "removed", name: "Ada" });
    await eventually(
      async () => noteAbout(cy, BEN),
      (state) => state === "out",
      "Cy's phone holds the note of the Remove",
      30_000,
    );
    await ada.stop();
    await isToldOfTheRemove(await startOld(net, { state: "removed", name: "Ben" }));
  });
});
