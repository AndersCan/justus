/**
 * Old drives after a Remove, split by what the tests cover. Shared helpers live in
 * `p2p-old-drives.helpers.ts`. Real Corestore and Hyperswarm.
 */
import { afterEach, describe, expect, it } from "vite-plus/test";
import fs from "node:fs";
import { join } from "node:path";
import { createHyperDriveStore } from "../src/adapters/hyper-drive-store.ts";
import { albumKeyOn, eventually, realNet, type Net } from "./real-peers.ts";
import { albumIn, type Peer } from "./p2p-scenarios.ts";
import { ok, addPhoto, letIn, open, pathsOn, ask } from "./p2p-old-drives.helpers.ts";
import { writeHandover } from "./fakes/handed-over-album.ts";

const nets: Net[] = [];
afterEach(async () => {
  for (const net of nets.splice(0)) await net.destroy();
});

describe("old drives after a Remove", () => {
  it("an Admin whose phone restarted before it cleared the old drive clears it at the next start", async () => {
    const net = await realNet();
    nets.push(net);
    const ada = await net.peer("Ada");
    const ben = await net.peer("Ben");
    const created = await ok(ada.store.createFolder("Trip"));
    const { id: folderId, shareKey, invite } = created.folder;
    await ok(ada.store.setActive(folderId));
    const benKey = await letIn(ada, ben, folderId, invite!.code);
    await addPhoto(ada, folderId, "one.jpg", 10);

    await ok(ada.store.removeMember(folderId, benKey));
    await eventually(
      async () => ada.events.some((e) => e.event === "move.cleared" && e.fields.why === "moved"),
      Boolean,
      "Ada to clear the old drive",
      60_000,
    );

    // The restart that cut the clear short, as the drive would have been left: the bytes are back.
    const old = await open(ada, { key: shareKey, albumKey: albumKeyOn(ada, shareKey) });
    const [one] = await pathsOn(old, 1);
    for await (const e of old.list(one!.photo)) {
      await old.put(e.path, new Uint8Array([10, 11, 12]), { metadata: e.metadata });
    }
    await old.put("/photos/late.jpg", new Uint8Array([9, 9]));
    await ada.stop();
    const back = await net.peer("Ada", ada.storageDir);
    await eventually(
      async () => back.events.some((e) => e.event === "move.cleared" && e.fields.why === "start"),
      Boolean,
      "Ada to clear the old drive at start",
      30_000,
    );
    const after = await open(back, { key: shareKey, albumKey: albumKeyOn(back, shareKey) });
    expect(await ask(after, one!.photo)).toBe("timedOut");
    expect(await ask(after, "/photos/late.jpg")).toBe("here");
  }, 90_000);

  it("an album an earlier Admin handed over moves to a new key with every photo, and hers no longer opens it", async () => {
    const net = await realNet();
    nets.push(net);
    const ada = await net.peer("Ada");
    const ben = await net.peer("Ben");
    const dee = await net.peer("Dee");
    const { folder } = await ok(ada.store.createFolder("Summer"));
    const { id: folderId, shareKey, invite } = folder;
    await letIn(ada, ben, folderId, invite!.code);
    await letIn(ada, dee, folderId, invite!.code);
    await addPhoto(ada, folderId, "one.jpg", 10);
    await addPhoto(ada, folderId, "two.jpg", 40);
    const benAlbum = (await eventually(
      () => albumIn(ben.store, shareKey),
      (album) => album?.role === "member",
      "Ben a member of the album",
      30_000,
    ))!;
    await addPhoto(ben, benAlbum.id, "b1.jpg", 100);
    // Before it took an album over, the new Admin's phone fetched every photo.
    const adaOnBen = await open(ben, { key: shareKey, albumKey: albumKeyOn(ben, shareKey) });
    for (const { photo, thumb } of await pathsOn(adaOnBen, 2)) {
      expect([await ask(adaOnBen, photo), await ask(adaOnBen, thumb)]).toEqual(["here", "here"]);
    }
    const oldKey = albumKeyOn(ada, shareKey);

    await ada.stop();
    await ben.stop();
    const closed = [ada, ben].map(({ storageDir }) => ({
      storageDir,
      fs,
      drives: createHyperDriveStore(join(storageDir, "corestore")),
    }));
    const [from, to] = closed;
    if (!from || !to) throw new Error("both phones are closed");
    const writeNote = await writeHandover({ from, to, folderId });
    await writeNote();
    for (const { drives } of closed) await drives.close();

    // The first start finds Ben the Admin; the one after makes the key, if the first did not.
    const adaBack = await net.peer("Ada", ada.storageDir);
    const first = await net.peer("Ben", ben.storageDir);
    await eventually(
      async () => (await first.store.folders()).folders[0]?.role,
      (role) => role === "creator",
      "Ben the Admin",
      60_000,
    );
    await first.stop();
    const benBack = await net.peer("Ben", ben.storageDir);
    const moved = await eventually(
      async () => (await benBack.store.folders()).folders[0]!.shareKey,
      (key) => key !== shareKey,
      "the album on new drives",
      60_000,
    );
    await eventually(
      async () => (await dee.store.folders()).folders[0]?.shareKey,
      (key) => key === moved,
      "Dee on the new drives",
      90_000,
    );
    await eventually(
      async () => (await adaBack.store.folders()).folders.length,
      (count) => count === 0,
      "the album left Ada's phone",
      60_000,
    );
    expect(albumKeyOn(benBack, moved)).not.toEqual(oldKey);
    expect(albumKeyOn(dee, moved)).toEqual(albumKeyOn(benBack, moved));

    await adaBack.stop();
    for (const peer of [benBack, dee]) {
      const shown = await eventually(
        () => peer.store.list({ all: true }),
        (photos) => photos.length >= 3,
        `${peer.name} listing every photo`,
        30_000,
      );
      expect(shown.map((photo) => `${photo.member?.name} ${photo.name}`).sort()).toEqual([
        "Ada one.jpg",
        "Ada two.jpg",
        "Ben b1.jpg",
      ]);
      for (const { member } of shown) {
        const drive = await open(peer, {
          key: member!.key,
          albumKey: albumKeyOn(peer, member!.key),
        });
        for (const { photo } of await pathsOn(drive, 1))
          expect(await ask(drive, photo)).toBe("here");
      }
    }
  }, 240_000);
});
