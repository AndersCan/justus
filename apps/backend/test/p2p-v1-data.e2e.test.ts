/** The update from v1.4.0, on data that v1.4.0 itself wrote. */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vite-plus/test";
import { startOld } from "./old-data.helpers.ts";
import { addPhoto } from "./p2p-old-drives.helpers.ts";
import type { Peer } from "./p2p-scenarios.ts";
import { eventually, type Net, realNet } from "./real-peers.ts";

/** Cy's identity in the `moved` data. */
const CY = "d8135a09526ba91b1e0774f28f7dd945263d58eb6d6a03ee15c0c814001aaf82";

let net: Net;
beforeEach(async () => {
  net = await realNet();
});
afterEach(() => net.destroy());

async function sees(peer: Peer, names: string[]) {
  await eventually(
    async () => (await peer.store.list({ all: true })).map((photo) => photo.name).sort(),
    (shown) => JSON.stringify(shown) === JSON.stringify([...names].sort()),
    `${peer.name} sees ${names.join()}, each once`,
    30_000,
  );
}

function savedAlbum(peer: Peer) {
  return JSON.parse(readFileSync(join(peer.storageDir, "justus.json"), "utf8")).folders[0];
}

describe("an album from v1.4.0", { timeout: 120_000 }, () => {
  it.each([
    { state: "normal", before: ["ada.jpg", "ben.jpg"] },
    { state: "moved", before: ["ada.jpg", "ben.jpg", "cy.jpg"] },
  ] as const)("goes on for everybody in it: $state", async ({ state, before }) => {
    const people = [
      await startOld(net, { version: "v1.4.0", state, name: "Ada" }),
      await startOld(net, { version: "v1.4.0", state, name: "Ben" }),
    ];
    for (const [index, peer] of people.entries()) {
      const { folders } = await peer.store.folders();
      await addPhoto(peer, folders[0]!.id, `new-${peer.name}.jpg`, 100 + 20 * index);
    }
    for (const peer of people) await sees(peer, [...before, "new-Ada.jpg", "new-Ben.jpg"]);
  });

  // Cy was still to follow the album to its new key, which nobody does any more. The look has no part in that.
  it.each([
    { state: "normal", out: [] },
    { state: "moved", out: [CY] },
  ] as const)(
    "puts nobody out when the Admin's phone looks whose the listed drives are, with every other phone off: $state",
    async ({ state, out }) => {
      const ada = await startOld(net, { version: "v1.4.0", state, name: "Ada" });
      const album = await eventually(
        async () => savedAlbum(ada),
        ({ areHoldersKnown, outOwed }) => areHoldersKnown === true && outOwed === undefined,
        "Ada's phone has looked, and signed what it owed",
        30_000,
      );
      const { members }: { members: { name: string }[] } = await ada.store.status();
      expect(members.map(({ name }) => name).toSorted()).toEqual(["Ada", "Ben"]);
      expect(Object.keys(album.holders)).toHaveLength(1);
      const notes: Record<string, { state: string }> = album.notes ?? {};
      expect(Object.keys(notes).filter((each) => notes[each]?.state === "out")).toEqual(out);
      expect(ada.events.filter(({ event }) => event === "holders.unnamed")).toEqual([]);
    },
  );
});
