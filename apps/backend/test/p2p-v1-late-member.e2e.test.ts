/**
 * Ada and Ben went on with their album on new keys in 1.4.0 while Cy's phone was off. She still has the album as it
 * was, to look at. She gets nothing of the one that went on until a new link lets her in, as anybody else.
 */
import { afterEach, beforeEach, expect, it } from "vite-plus/test";
import { changedApp, closeChangedApps, coresIn } from "./changed-app.ts";
import { startOld, unpackOld } from "./old-data.helpers.ts";
import { addPhoto, letIn } from "./p2p-old-drives.helpers.ts";
import type { Peer } from "./p2p-scenarios.ts";
import { eventually, type Net, realNet } from "./real-peers.ts";
import { keyOf } from "./video-album.ts";

const MOVED = { version: "v1.4.0", state: "moved" } as const;
/** How long an asking phone must get nothing. Somebody let in gets everything within a second. */
const QUIET_MS = 6_000;

let net: Net;
beforeEach(async () => {
  net = await realNet();
});
afterEach(async () => {
  await closeChangedApps();
  await net.destroy();
});

async function albumOf(peer: Peer) {
  const { folders } = await peer.store.folders();
  return folders.find(({ notice }) => notice === undefined)!;
}

async function untilShown(peer: Peer, names: string[]) {
  const { id } = await albumOf(peer);
  await eventually(
    async () =>
      (await peer.store.list({ all: true }))
        .filter(({ folderId }) => folderId === id)
        .map(({ name }) => name)
        .sort(),
    (shown) => JSON.stringify(shown) === JSON.stringify([...names].sort()),
    `${peer.name} sees ${names.join()}, each once`,
    30_000,
  );
}

function isSignedOut(peer: Peer): boolean {
  return peer.events.some(({ event, fields }) => event === "note.kept" && fields.state === "out");
}

it("gives her nothing, from nobody, while she has no new link", async () => {
  const ada = await startOld(net, { ...MOVED, name: "Ada" });
  const ben = await startOld(net, { ...MOVED, name: "Ben" });
  const { shareKey } = await albumOf(ada);
  const drives = [shareKey, await keyOf(ada, "Ben")];
  await eventually(
    async () => isSignedOut(ben),
    (isOut) => isOut,
    "Ben hears that she is not in it",
    30_000,
  );
  const cores = await coresIn({
    storageDir: unpackOld({ ...MOVED, name: "Ben" }),
    driveKeys: drives,
  });
  const app = await changedApp({ net, cores, identityDir: unpackOld({ ...MOVED, name: "Cy" }) });
  await eventually(
    async () => app.connections(),
    (count) => count > 1,
    "she meets both",
    30_000,
  );
  await new Promise((resolve) => setTimeout(resolve, QUIET_MS));
  expect(await app.blocks()).toEqual({});
}, 120_000);

it("lets her in with a new link, with her old copy beside it", async () => {
  const ada = await startOld(net, { ...MOVED, name: "Ada" });
  const ben = await startOld(net, { ...MOVED, name: "Ben" });
  const cy = await startOld(net, { ...MOVED, name: "Cy" });
  const { id, invite } = await albumOf(ada);
  await letIn(ada, cy, id, invite!.code);
  await eventually(
    () => cy.store.folders(),
    ({ folders }) => folders.some(({ notice, role }) => notice === undefined && role === "member"),
    "Cy can add photos to the album that went on",
    30_000,
  );
  await addPhoto(cy, (await albumOf(cy)).id, "again.jpg", 200);
  for (const peer of [ada, ben, cy]) {
    await untilShown(peer, ["ada.jpg", "again.jpg", "ben.jpg", "cy.jpg"]);
  }
  const { members }: { members: { name: string }[] } = await ada.store.status();
  expect(members.map(({ name }) => name).sort()).toEqual(["Ada", "Ben", "Cy"]);
  const { folders } = await eventually(
    () => cy.store.folders(),
    ({ asks }) => asks.length === 0,
    "Cy's ask is done",
    30_000,
  );
  expect(folders).toHaveLength(2);
  const old = folders.find(({ notice }) => notice?.kind === "oldVersion");
  const inOld = (await cy.store.list({ all: true })).filter(({ folderId }) => folderId === old!.id);
  expect(inOld.map(({ name }) => name).sort()).toEqual(["ada.jpg", "cy.jpg"]);
}, 120_000);
