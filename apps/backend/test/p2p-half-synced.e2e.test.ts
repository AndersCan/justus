/**
 * An album from v0.6.0 in which the Admin's phone has heard of somebody's drive and has nothing of its index, so it
 * cannot tell whose the drive is. It waits for their phone to come, for as long as that takes.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import Corestore from "corestore";
import Hyperdrive from "hyperdrive";
import { afterEach, beforeEach, expect, it } from "vite-plus/test";
import { startOld, unpackOld } from "./old-data.helpers.ts";
import { addPhoto } from "./p2p-old-drives.helpers.ts";
import type { Peer } from "./p2p-scenarios.ts";
import { eventually, type Net, realNet } from "./real-peers.ts";

const WAIT_MS = 60_000;
/** Longer than each phone needs to hand on a photo. */
const QUIET_MS = 5_000;

let net: Net;
beforeEach(async () => {
  net = await realNet();
});
afterEach(() => net.destroy());

function savedAlbum(storageDir: string) {
  return JSON.parse(readFileSync(join(storageDir, "justus.json"), "utf8")).folders[0];
}

async function onDisk(storageDir: string, run: (open: (key: string) => any) => Promise<void>) {
  const [{ key }] = savedAlbum(storageDir).albumKeys;
  const store = new Corestore(join(storageDir, "corestore"));
  await run((drive) => {
    return new Hyperdrive(store.session(), Buffer.from(drive, "hex"), {
      encryptionKey: Buffer.from(key, "hex"),
    });
  });
  await store.close();
}

/** Ada's phone, off, which has nothing of the drives of these people. Resolves to the listed drive of each by name. */
async function adaWithout(names: readonly string[]) {
  const storageDir = unpackOld({ state: "normal", name: "Ada" });
  const driveOf = new Map<string, string>();
  await onDisk(storageDir, async (open) => {
    const album = open(savedAlbum(storageDir).shareKey);
    await album.ready();
    const { members } = JSON.parse(String(await album.get("/members.json")));
    for (const { key, name } of Object.values<{ key: string; name: string }>(members)) {
      driveOf.set(name, key);
    }
    for (const name of names) {
      const drive = open(driveOf.get(name) ?? "");
      await drive.ready();
      await drive.core.clear(0, drive.core.length);
    }
  });
  return { storageDir, driveOf };
}

async function hasPhoto(peer: Peer, name: string): Promise<boolean> {
  return (await peer.store.list({ all: true })).some((photo) => photo.name === name);
}

function getsPhoto(peer: Peer, name: string): Promise<boolean> {
  return eventually(() => hasPhoto(peer, name), Boolean, `${peer.name} gets ${name}`, WAIT_MS);
}

async function peopleOn(peer: Peer): Promise<string[]> {
  const { members }: { members: { name: string }[] } = await peer.store.status();
  return members.map(({ name }) => name).toSorted();
}

async function albumIdOn(peer: Peer): Promise<string> {
  return (await peer.store.folders()).folders[0]?.id ?? "";
}

it.each([{ half: ["Cy"] }, { half: ["Ben", "Cy"] }])(
  "everybody stays while the Admin's phone cannot tell whose the drives of $half are, and goes on once they come",
  async ({ half }) => {
    const { storageDir } = await adaWithout(half);
    const ada = await net.peer("Ada", storageDir);
    await new Promise((resolve) => setTimeout(resolve, QUIET_MS));
    expect(await peopleOn(ada)).toEqual(["Ada", "Ben", "Cy"]);
    await addPhoto(ada, await albumIdOn(ada), "new.jpg", 90);
    // Only the Admin's phone is there to get it from.
    const cy = await startOld(net, { state: "normal", name: "Cy" });
    await getsPhoto(cy, "new.jpg");
    const ben = await startOld(net, { state: "normal", name: "Ben" });
    await getsPhoto(ben, "new.jpg");
    await eventually(
      async () => savedAlbum(storageDir).areHoldersKnown,
      (isKnown) => isKnown === true,
      "Ada's phone knows whose each drive is",
      WAIT_MS,
    );
    expect(await peopleOn(ada)).toEqual(["Ada", "Ben", "Cy"]);
    expect(Object.keys(savedAlbum(storageDir).holders)).toHaveLength(2);
  },
  200_000,
);

it.each(["Ben", "Cy"])(
  "the Admin removes Cy while neither his drive nor Ben's can be named, and %s comes first: Ben stays and Cy is out",
  async (first) => {
    const { storageDir, driveOf } = await adaWithout(["Ben", "Cy"]);
    const ada = await net.peer("Ada", storageDir);
    const albumId = await albumIdOn(ada);
    expect((await ada.store.removeMember(albumId, driveOf.get("Cy") ?? ""))[0]).toBeNull();
    expect(await peopleOn(ada)).toEqual(["Ada", "Ben"]);
    await addPhoto(ada, albumId, "new.jpg", 90);
    const early = await startOld(net, { state: "normal", name: first });
    if (first === "Cy") {
      await new Promise((resolve) => setTimeout(resolve, QUIET_MS));
      expect(await hasPhoto(early, "new.jpg")).toBe(false);
    }
    const late = await startOld(net, { state: "normal", name: first === "Cy" ? "Ben" : "Cy" });
    const [ben, cy] = first === "Cy" ? [late, early] : [early, late];
    await getsPhoto(ben, "new.jpg");
    await eventually(
      async () => (await cy.store.folders()).folders[0]?.notice?.kind,
      (kind) => kind === "removed",
      "Cy hears that he is out",
      WAIT_MS,
    );
    expect(await hasPhoto(cy, "new.jpg")).toBe(false);
    expect(await peopleOn(ada)).toEqual(["Ada", "Ben"]);
  },
  200_000,
);
