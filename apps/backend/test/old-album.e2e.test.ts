/** Albums that v0.5.0 made, and one that a member still had when 1.4.0 moved it: they can only be looked at. */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vite-plus/test";
import { PhotoError } from "../src/photo-error.ts";
import type { Drive } from "../src/ports/drive-store.ts";
import { type OldState, type OldVersion, startOld } from "./old-data.helpers.ts";
import { addPhoto, letIn, ok } from "./p2p-old-drives.helpers.ts";
import type { Peer } from "./p2p-scenarios.ts";
import { eventually, type Net, realNet } from "./real-peers.ts";

let net: Net;
beforeEach(async () => {
  net = await realNet();
});
afterEach(() => net.destroy());

async function shown(peer: Peer, folderId?: string) {
  const photos = await peer.store.list({ all: true });
  const mine =
    folderId === undefined ? photos : photos.filter((each) => each.folderId === folderId);
  return mine.map(({ name }) => name).sort();
}

async function albumOf(peer: Peer) {
  const { folders } = await peer.store.folders();
  return folders[0]!;
}

function savedAlbums(peer: Peer): unknown[] {
  return JSON.parse(readFileSync(join(peer.storageDir, "justus.json"), "utf8")).folders;
}

interface OldPhone {
  version: OldVersion;
  state: OldState;
  name: string;
  /** What that phone had of the album when the old version stopped, in full or as a small copy. */
  had: string[];
}

const OLD_PHONES: OldPhone[] = [
  { version: "v0.5.0", state: "plain", name: "Ada", had: ["ada.jpg", "ben.jpg", "cy.jpg"] },
  { version: "v0.5.0", state: "plain", name: "Ben", had: ["ada.jpg", "ben.jpg"] },
  { version: "v0.5.0", state: "handed", name: "Ben", had: ["ada.jpg", "ben.jpg"] },
  { version: "v0.5.0", state: "handed", name: "Cy", had: ["ada.jpg", "cy.jpg"] },
  { version: "v1.4.0", state: "moved", name: "Cy", had: ["ada.jpg", "cy.jpg"] },
];

describe("an album from an old version", { timeout: 120_000 }, () => {
  it.each(OLD_PHONES)(
    "$version $state: $name still has every photo that was there, to look at",
    async (phone) => {
      const peer = await startOld(net, phone);
      const before = savedAlbums(peer);
      const album = await albumOf(peer);
      expect(album).toMatchObject({ name: "Trip", role: "reader", notice: { kind: "oldVersion" } });
      expect(await shown(peer)).toEqual(phone.had);
      await expect(addPhoto(peer, album.id, "late.jpg", 90)).rejects.toThrow();
      expect(await shown(peer)).toEqual(phone.had);
      // Nothing of it changed on disk, so it is there after every start.
      expect(savedAlbums(peer)).toEqual(before);
    },
  );

  it("goes to nobody, and takes nothing from anybody", async () => {
    const ada = await startOld(net, { version: "v0.5.0", state: "plain", name: "Ada" });
    const ben = await startOld(net, { version: "v0.5.0", state: "plain", name: "Ben" });
    await albumOf(ada);
    const { shareKey } = await albumOf(ben);
    // They do meet: Ben asks to join a new album of Ada's.
    const { folder } = await ok(ada.store.createFolder("Trip again"));
    await addPhoto(ada, folder.id, "new.jpg", 120);
    await letIn(ada, ben, folder.id, folder.invite!.code);
    await eventually(
      () => shown(ben),
      (names) => names.includes("new.jpg"),
      "Ben sees the new album",
      60_000,
    );
    const old: Drive = await ok(ben.drives.open(shareKey, { timeoutMs: 5_000 }));
    expect(old.stats().peers).toBe(0);
  });

  it("gives the person their own photos to share or save, and nobody else's", async () => {
    const ben = await startOld(net, { version: "v0.5.0", state: "plain", name: "Ben" });
    const { id: folderId } = await albumOf(ben);
    const photos = await ben.store.list({ all: true });
    const idOf = (name: string) => photos.find((photo) => photo.name === name)?.id ?? "";
    const share = { folderId, batch: "0a".repeat(8) };
    expect(await ok(ben.store.copyOut(idOf("ben.jpg"), share))).toMatchObject({
      name: expect.stringMatching(/\.jpg$/),
    });
    expect((await ben.store.copyOut(idOf("ada.jpg"), share))[0]?.code).toBe(PhotoError.NOT_FOUND);
  });

  it("can be archived and brought back", async () => {
    const ben = await startOld(net, { version: "v0.5.0", state: "plain", name: "Ben" });
    const { id } = await albumOf(ben);
    await ok(ben.store.archiveAlbum(id));
    const hidden = await ben.store.folders();
    expect(hidden.folders).toEqual([]);
    expect(hidden.archived).toMatchObject([{ id, notice: { kind: "oldVersion" } }]);
    await ok(ben.store.restoreAlbum(id));
    expect(await albumOf(ben)).toMatchObject({ id, notice: { kind: "oldVersion" } });
  });

  it("goes when the person deletes it from their phone", async () => {
    const ben = await startOld(net, { version: "v0.5.0", state: "plain", name: "Ben" });
    await ok(ben.store.leaveAlbum((await albumOf(ben)).id));
    expect((await ben.store.folders()).folders).toEqual([]);
    expect(savedAlbums(ben)).toEqual([]);
  });
});
