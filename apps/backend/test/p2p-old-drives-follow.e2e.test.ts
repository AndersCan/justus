/**
 * Old drives after a Remove, split by what the tests cover. Shared helpers live in
 * `p2p-old-drives.helpers.ts`. Real Corestore and Hyperswarm.
 */
import { afterEach, describe, expect, it } from "vite-plus/test";
import { albumKeyOn, eventually, realNet, type Net } from "./real-peers.ts";
import { albumIn, type Peer } from "./p2p-scenarios.ts";
import { ok, addPhoto, letIn, open, pathsOn, ask } from "./p2p-old-drives.helpers.ts";

const nets: Net[] = [];
afterEach(async () => {
  for (const net of nets.splice(0)) await net.destroy();
});

describe("old drives after a Remove", () => {
  it("a phone that follows a Remove no longer says it holds photos it has not fetched again", async () => {
    const net = await realNet();
    nets.push(net);
    const ada = await net.peer("Ada");
    const ben = await net.peer("Ben");
    const cy = await net.peer("Cy");
    const created = await ok(ada.store.createFolder("Trip"));
    const { id: folderId, shareKey, invite } = created.folder;
    await ok(ada.store.setActive(folderId));
    const benKey = await letIn(ada, ben, folderId, invite!.code);
    const cyOld = await letIn(ada, cy, folderId, invite!.code);
    await addPhoto(ada, folderId, "one.jpg", 10);
    await eventually(
      () => albumIn(cy.store, shareKey),
      (a) => a?.role === "member",
      "Cy a member of the album",
      30_000,
    );
    const onCy = await open(cy, { key: shareKey, albumKey: albumKeyOn(cy, shareKey) });
    const [one] = await pathsOn(onCy, 1);
    expect(await ask(onCy, one!.photo)).toBe("here");
    const heldPath = `/held/${one!.photo.slice("/photos/".length).split(".")[0]}`;
    const cyDrive = await open(cy, { key: cyOld, albumKey: albumKeyOn(cy, shareKey) });
    await cyDrive.put("/holding.json", Buffer.from(JSON.stringify({ version: 1 })));
    await cyDrive.put(heldPath, Buffer.from("1"));

    await ok(ada.store.removeMember(folderId, benKey));
    const moved = await eventually(
      async () => (await cy.store.folders()).folders[0],
      (a) => a !== undefined && a.shareKey !== shareKey && a.role === "member",
      "Cy following the album",
      30_000,
    );
    const albumKey = albumKeyOn(cy, moved!.shareKey);
    const newAlbum = await open(cy, { key: moved!.shareKey, albumKey });
    const members = await eventually(
      async () =>
        Object.values(
          JSON.parse((await newAlbum.readSmall("/members.json", 65_536)) ?? "{}").members ?? {},
        ) as { key: string }[],
      (list) => list.length === 1,
      "Cy on the new album's list",
      30_000,
    );
    const cyNew = await open(cy, { key: members[0]!.key, albumKey });
    expect(cyNew.key).not.toBe(cyOld);
    await cy.store.list({ all: true });
    const marks: string[] = [];
    for await (const entry of cyNew.list("/held")) marks.push(entry.path);
    expect(await newAlbum.has(one!.photo)).toBe(false);
    expect(marks).toEqual([]);
  }, 90_000);

  it("a staying phone whose clear was cut short by a restart clears the old Admin drive at the next start", async () => {
    const net = await realNet();
    nets.push(net);
    const ada = await net.peer("Ada");
    const ben = await net.peer("Ben");
    const cy = await net.peer("Cy");
    let dee = await net.peer("Dee");

    const created = await ok(ada.store.createFolder("Summer"));
    const { id: folderId, shareKey, invite } = created.folder;
    await ok(ada.store.setActive(folderId));
    const benKey = await letIn(ada, ben, folderId, invite!.code);
    const cyKey = await letIn(ada, cy, folderId, invite!.code);
    await letIn(ada, dee, folderId, invite!.code);
    const side = await ok(cy.store.createFolder("Side"));
    await letIn(cy, ben, side.folder.id, side.folder.invite!.code);
    await letIn(cy, dee, side.folder.id, side.folder.invite!.code);

    const cleared0 = (peer: Peer, drive: string) =>
      peer.events.some((e) => e.event === "move.cleared" && e.fields.drive === drive.slice(0, 8));
    await addPhoto(ada, folderId, "one.jpg", 10);
    await addPhoto(ada, folderId, "two.jpg", 40);
    const albumOf = (peer: Peer, key: string) =>
      eventually(
        () => albumIn(peer.store, key),
        (a) => a?.role === "member",
        `${peer.name} a member of the album`,
        30_000,
      ).then((a) => a!);
    const benAlbum = await albumOf(ben, shareKey);
    await albumOf(cy, shareKey);
    const deeAlbum = await albumOf(dee, shareKey);
    await ok(ben.store.setActive(benAlbum.id));
    await addPhoto(ben, benAlbum.id, "b1.jpg", 100);

    const oldB0 = benAlbum.driveKey;
    const [one, two] = await pathsOn(
      await open(ada, { key: shareKey, albumKey: albumKeyOn(ada, shareKey) }),
      2,
    );
    const [b1] = await pathsOn(
      await open(ada, { key: oldB0, albumKey: albumKeyOn(ada, shareKey) }),
      1,
    );
    const adaOnCy = await open(cy, { key: shareKey, albumKey: albumKeyOn(cy, shareKey) });
    expect(await ask(adaOnCy, one!.photo)).toBe("here");
    await pathsOn(await open(cy, { key: oldB0, albumKey: albumKeyOn(cy, shareKey) }), 1);
    expect(
      await ask(
        await open(dee, { key: shareKey, albumKey: albumKeyOn(dee, shareKey) }),
        two!.photo,
      ),
    ).toBe("here");

    await ok(ada.store.handOver(folderId, benKey));
    await eventually(
      async () => (await ada.store.folders()).folders.length,
      (n) => n === 0,
      "the album left Ada's phone",
      60_000,
    );
    await ada.stop();
    await eventually(
      async () => (await albumIn(ben.store, shareKey))?.role,
      (role) => role === "creator",
      "Ben the Admin",
      60_000,
    );

    // Dee's first clear of Ada's drive stops part way, as a restart mid-clear would leave it.
    const realOpen = dee.drives.open.bind(dee.drives);
    (dee.drives as { open: typeof realOpen }).open = (async (key, o) => {
      const [err, drive] = await realOpen(key, o);
      if (err || key !== shareKey) return [err, drive];
      return [
        null,
        new Proxy(drive, {
          get: (target, prop, receiver) =>
            prop === "clear"
              ? () => Promise.reject(new Error("stopped part way"))
              : Reflect.get(target, prop, receiver),
        }),
      ];
    }) as typeof realOpen;
    await ok(ben.store.removeMember(benAlbum.id, cyKey));
    const moved = (await ben.store.folders()).folders.find((f) => f.id === benAlbum.id)!;
    expect(moved.shareKey).not.toBe(shareKey);
    await eventually(
      async () => (await dee.store.folders()).folders.find((f) => f.id === deeAlbum.id)?.shareKey,
      (key) => key === moved.shareKey,
      "Dee on the new key",
      90_000,
    );
    await eventually(
      async () =>
        dee.events.some(
          (e) =>
            e.event === "error" &&
            e.fields.where === "move.clear" &&
            e.fields.drive === shareKey.slice(0, 8),
        ),
      (r) => r,
      "Dee's clear of Ada's drive cut short",
      90_000,
    );
    expect(cleared0(dee, shareKey)).toBe(false);
    await dee.stop();
    dee = await net.peer("Dee", dee.storageDir);
    const cleared = (peer: Peer, drive: string) =>
      peer.events.some((e) => e.event === "move.cleared" && e.fields.drive === drive.slice(0, 8));
    await eventually(
      async () => [cleared(ben, shareKey), cleared(ben, oldB0)].join(),
      (r) => r === "true,true",
      "Ben to clear the old drives",
      60_000,
    );

    await new Promise((r) => setTimeout(r, 30_000));
    expect(cleared(dee, shareKey)).toBe(true);
    await addPhoto(cy, side.folder.id, "control.jpg", 70);
    const sideOnCy = await open(cy, {
      key: side.folder.shareKey,
      albumKey: albumKeyOn(cy, side.folder.shareKey),
    });
    const [control] = await pathsOn(sideOnCy, 1);
    for (const peer of [ben, dee]) {
      const sideOnPeer = await open(peer, {
        key: side.folder.shareKey,
        albumKey: albumKeyOn(peer, side.folder.shareKey),
      });
      await eventually(
        () => ask(sideOnPeer, control!.photo),
        (r) => r === "here",
        `${peer.name} reaching Cy after the Remove`,
        15_000,
      );
    }

    const adaOld = await open(cy, { key: shareKey, albumKey: albumKeyOn(cy, shareKey) });
    expect(await ask(adaOld, two!.photo)).toBe("timedOut");
    const benOld = await open(cy, { key: oldB0, albumKey: albumKeyOn(cy, shareKey) });
    expect(await ask(benOld, b1!.photo)).toBe("timedOut");
    expect(await ask(adaOld, one!.photo)).toBe("here");

    for (const peer of [ben, dee]) {
      const shown = await eventually(
        async () => (await peer.store.list({ all: true })).filter((p) => p.name !== "control.jpg"),
        (photos) => photos.length >= 3,
        `${peer.name} listing every photo`,
        30_000,
      );
      expect(
        shown
          .map((p) => p.name)
          .filter((n) => n !== "control.jpg")
          .sort(),
      ).toEqual(["b1.jpg", "one.jpg", "two.jpg"]);
      for (const p of shown) {
        if (p.name !== "b1.jpg") expect(p.member?.name).toBe("Ada");
      }
    }
  }, 180_000);
});
