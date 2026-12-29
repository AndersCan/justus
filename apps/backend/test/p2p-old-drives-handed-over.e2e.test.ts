/**
 * Old drives of albums that moved: with an earlier version, or once a handed-over album gets its key. Helpers:
 * `p2p-old-drives.helpers.ts`. Real Corestore and Hyperswarm.
 */
import { afterEach, describe, expect, it } from "vite-plus/test";
import fs from "node:fs";
import { join } from "node:path";
import { createHyperDriveStore } from "../src/adapters/hyper-drive-store.ts";
import { albumKeyOn, eventually, realNet, type Net } from "./real-peers.ts";
import { albumIn } from "./p2p-scenarios.ts";
import { ok, addPhoto, letIn, open, pathsOn, ask } from "./p2p-old-drives.helpers.ts";
import { smallPhoto } from "./small-photo.ts";
import { writeHandover } from "./fakes/handed-over-album.ts";

const nets: Net[] = [];
afterEach(async () => {
  for (const net of nets.splice(0)) await net.destroy();
});

describe("the old drives of an album that moved", () => {
  it("an album that moved with an earlier version gives back the old drive's photos at the next start", async () => {
    const net = await realNet();
    nets.push(net);
    const ada = await net.peer("Ada");
    const { folder } = await ok(ada.store.createFolder("Trip"));
    await addPhoto(ada, folder.id, "one.jpg", 10);
    const albumKey = albumKeyOn(ada, folder.shareKey);
    const [one] = await pathsOn(await open(ada, { key: folder.shareKey, albumKey }), 1);
    await ada.stop();

    // As the move left it when the app closed before the clear: the album's photo is on both drives.
    const drives = createHyperDriveStore(join(ada.storageDir, "corestore"));
    const old = await drives.openOwn("moved-from", { albumKey });
    await old.put(one!.photo, smallPhoto(10, 11, 12));
    await old.put("/photos/late.jpg", new Uint8Array([9, 9]));
    await drives.close();
    const statePath = join(ada.storageDir, "justus.json");
    const saved = JSON.parse(fs.readFileSync(statePath, "utf8"));
    saved.folders[0].pastKeys = [old.key];
    fs.writeFileSync(statePath, JSON.stringify(saved));

    const back = await net.peer("Ada", ada.storageDir);
    await eventually(
      async () => back.events.some((e) => e.event === "move.cleared" && e.fields.why === "start"),
      Boolean,
      "Ada to clear the old drive at start",
      30_000,
    );
    const after = await open(back, { key: old.key, albumKey });
    expect(await ask(after, one!.photo)).toBe("timedOut");
    // The only copy of a photo is never cleared.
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
    // People in an album have met before one of them takes it over: Dee's phone knows whose drive Ben's is.
    await eventually(
      async () => (await albumIn(dee.store, shareKey))?.identities ?? [],
      (known) =>
        known.some(({ identity }: { identity: string }) => identity === ben.store.identity()),
      "Dee knows who Ben is",
      30_000,
    );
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

  it("a member who was off through a handover catches up from the new Admin alone", async () => {
    const net = await realNet();
    nets.push(net);
    const ada = await net.peer("Ada");
    const ben = await net.peer("Ben");
    let dee = await net.peer("Dee");
    const { folder } = await ok(ada.store.createFolder("Summer"));
    const { id: folderId, shareKey, invite } = folder;
    await letIn(ada, ben, folderId, invite!.code);
    await letIn(ada, dee, folderId, invite!.code);
    await eventually(
      async () => (await albumIn(dee.store, shareKey))?.identities ?? [],
      (known) =>
        known.some(({ identity }: { identity: string }) => identity === ben.store.identity()),
      "Dee knows who Ben is",
      30_000,
    );
    await dee.stop();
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

    // Ben needs Ada's phone once to become the Admin; after that hers stays off.
    const adaBack = await net.peer("Ada", ada.storageDir);
    let benBack = await net.peer("Ben", ben.storageDir);
    const albumOn = async (peer: typeof ben) => (await peer.store.folders()).folders[0];
    await eventually(
      () => albumOn(benBack),
      (album) => album?.role === "creator",
      "Ben the Admin",
      60_000,
    );
    await adaBack.stop();

    for (const round of [1, 2]) {
      dee = await net.peer("Dee", dee.storageDir);
      const [bens, dees] = [`b${round}.jpg`, `d${round}.jpg`];
      await addPhoto(benBack, (await albumOn(benBack))!.id, bens, round * 10);
      await eventually(
        async () => (await dee.store.list({ all: true })).map(({ name }) => name),
        (names) => names.includes(bens),
        `Dee has Ben's photo, round ${round}`,
        60_000,
      );
      await addPhoto(dee, (await albumOn(dee))!.id, dees, round * 30);
      await eventually(
        async () => (await benBack.store.list({ all: true })).map(({ name }) => name),
        (names) => names.includes(dees),
        `Ben has Dee's photo, round ${round}`,
        60_000,
      );
      await dee.stop();
      await benBack.stop();
      benBack = await net.peer("Ben", ben.storageDir);
    }
  }, 300_000);
});
