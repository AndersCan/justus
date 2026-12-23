/**
 * Old drives after a Remove, split by what the tests cover. Shared helpers live in
 * `p2p-old-drives.helpers.ts`. Real Corestore and Hyperswarm.
 */
import { afterEach, describe, expect, it } from "vite-plus/test";
import { albumKeyOn, eventually, realNet, type Net } from "./real-peers.ts";
import { albumIn, type Peer } from "./p2p-scenarios.ts";
import {
  ok,
  addPhoto,
  letIn,
  open,
  pathsOn,
  ask,
  type ClearedOptions,
} from "./p2p-old-drives.helpers.ts";

const nets: Net[] = [];
afterEach(async () => {
  for (const net of nets.splice(0)) await net.destroy();
});

describe("old drives after a Remove", () => {
  it("after a Remove, the old keys open no photo the removed phone never opened", async () => {
    const net = await realNet();
    nets.push(net);
    const ada = await net.peer("Ada");
    const ben = await net.peer("Ben");
    const cy = await net.peer("Cy");

    const created = await ok(ada.store.createFolder("Trip"));
    const { id: folderId, shareKey, invite } = created.folder;
    await ok(ada.store.setActive(folderId));
    const benKey = await letIn(ada, ben, folderId, invite!.code);
    await letIn(ada, cy, folderId, invite!.code);

    const side = await ok(cy.store.createFolder("Side"));
    await letIn(cy, ben, side.folder.id, side.folder.invite!.code);

    await addPhoto(ada, folderId, "one.jpg", 10);
    await addPhoto(ada, folderId, "two.jpg", 40);

    const cyAlbum = await eventually(
      () => albumIn(cy.store, shareKey),
      (a) => a?.role === "member",
      "Cy a member of the album",
      30_000,
    ).then((a) => a!);
    await ok(cy.store.setActive(cyAlbum.id));
    await addPhoto(cy, cyAlbum.id, "cy.jpg", 100);
    const cyOld = cyAlbum.driveKey;
    const oldOnAda = await open(ada, { key: shareKey, albumKey: albumKeyOn(ada, shareKey) });
    const [one, two] = await pathsOn(oldOnAda, 2);
    const cyOnAda = await open(ada, { key: cyOld, albumKey: albumKeyOn(ada, shareKey) });
    const [cyPaths] = await pathsOn(cyOnAda, 1);
    expect(await ask(cyOnAda, cyPaths!.photo)).toBe("here");
    expect(await ask(cyOnAda, cyPaths!.thumb)).toBe("here");
    const oldOnBen = await open(ben, { key: shareKey, albumKey: albumKeyOn(ben, shareKey) });
    expect(await ask(oldOnBen, one!.photo)).toBe("here");
    expect(await ask(oldOnBen, one!.thumb)).toBe("here");
    const oldOnCy = await open(cy, { key: shareKey, albumKey: albumKeyOn(cy, shareKey) });
    expect(await ask(oldOnCy, two!.photo)).toBe("here");
    expect(await ask(oldOnCy, two!.thumb)).toBe("here");

    await ok(ada.store.removeMember(folderId, benKey));
    const moved = (await ada.store.folders()).folders.find((f) => f.id === folderId)!;
    expect(moved.shareKey).not.toBe(shareKey);
    const cleared = (peer: Peer, why: string) =>
      peer.events.some((e) => e.event === "move.cleared" && e.fields.why === why);
    function clearedBytes(peer: Peer, options: ClearedOptions) {
      return peer.events.some(
        (e) =>
          e.event === "move.cleared" &&
          e.fields.why === options.why &&
          Number(e.fields.cleared) > 0,
      );
    }
    await eventually(
      async () => (await albumIn(cy.store, moved.shareKey))?.role,
      (role) => role === "member",
      "Cy a member on the new key",
      60_000,
    );
    await eventually(
      async () =>
        [
          cleared(ada, "moved"),
          cleared(cy, "followed"),
          clearedBytes(cy, { why: "own" }),
          clearedBytes(ada, { why: "copied" }),
        ].join(),
      (r) => r === "true,true,true,true",
      "Ada and Cy to clear the old drive",
      60_000,
    );

    await addPhoto(cy, side.folder.id, "control.jpg", 70);
    const sideOnCy = await open(cy, {
      key: side.folder.shareKey,
      albumKey: albumKeyOn(cy, side.folder.shareKey),
    });
    const [control] = await pathsOn(sideOnCy, 1);
    const sideOnBen = await open(ben, {
      key: side.folder.shareKey,
      albumKey: albumKeyOn(ben, side.folder.shareKey),
    });
    await eventually(
      () => ask(sideOnBen, control!.photo),
      (r) => r === "here",
      "Ben reaching Cy after the Remove",
      15_000,
    );

    const cyOnBen = await open(ben, { key: cyOld, albumKey: albumKeyOn(ben, shareKey) });
    expect(await ask(cyOnBen, cyPaths!.photo)).toBe("timedOut");
    expect(await ask(cyOnBen, cyPaths!.thumb)).toBe("timedOut");
    expect(await ask(oldOnBen, two!.photo)).toBe("timedOut");
    expect(await ask(oldOnBen, two!.thumb)).toBe("timedOut");
    expect(await ask(oldOnBen, one!.photo)).toBe("here");
    expect(await ask(oldOnBen, one!.thumb)).toBe("here");

    const onCy = await open(cy, { key: moved.shareKey, albumKey: albumKeyOn(cy, moved.shareKey) });
    const kept = await pathsOn(onCy, 2);
    expect(kept.map((k) => k.photo)).toEqual([one!.photo, two!.photo]);
    for (const peer of [ada, cy]) {
      const names = (await peer.store.list({ all: true })).map((p) => p.name);
      expect(names).toContain("cy.jpg");
    }
    expect(await ask(onCy, two!.photo)).toBe("here");
  }, 90_000);
});
