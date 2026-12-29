/** The update from v1.4.0, on data that v1.4.0 itself wrote. */
import { afterEach, beforeEach, describe, it } from "vite-plus/test";
import { startOld } from "./old-data.helpers.ts";
import { addPhoto } from "./p2p-old-drives.helpers.ts";
import type { Peer } from "./p2p-scenarios.ts";
import { eventually, type Net, realNet } from "./real-peers.ts";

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
});
