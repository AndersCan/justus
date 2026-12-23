/**
 * After a Remove, the album's old drives serve no photo the removed phone never
 * opened. Real Corestore and Hyperswarm, because a fake world refills a cleared
 * file from any other holder. It stages thumbnails with node:fs, so it cannot
 * live in the Bare-shared `p2p-scenarios.ts`.
 */
import { afterEach, describe, expect, it } from "vite-plus/test";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { Drive } from "../src/ports/drive-store.ts";
import { albumKeyOn, eventually, realNet, type Net } from "./real-peers.ts";
import { albumIn, type Peer } from "./p2p-scenarios.ts";

interface ClearedOptions {
  why: string;
}

const nets: Net[] = [];
afterEach(async () => {
  for (const net of nets.splice(0)) await net.destroy();
});

async function ok<T>(result: Promise<readonly [{ message: string } | null, T | null]>): Promise<T> {
  const [err, value] = await result;
  if (err) throw new Error(err.message);
  return value as T;
}

async function addPhoto(peer: Peer, folderId: string, name: string, seed: number) {
  const cache = join(peer.storageDir, "cache");
  mkdirSync(cache, { recursive: true });
  const display = join(cache, `${name}-display.jpg`);
  const thumb = join(cache, `${name}-thumb.jpg`);
  writeFileSync(display, new Uint8Array([seed, seed + 1, seed + 2]));
  writeFileSync(thumb, new Uint8Array([seed + 10, seed + 11]));
  await ok(peer.store.add(display, name, folderId, { thumb }));
}

/** Who asks with the owner's invite and is let in as a Collaborator; returns the asker's key. */
async function letIn(owner: Peer, who: Peer, folderId: string, code: string) {
  const owned = (owner.store.debugState() as { identityDrive: string }).identityDrive;
  await ok(who.store.ask({ code, owner: owned }));
  const { requests } = await eventually(
    () => owner.store.requests(),
    (r) => r.requests.length > 0,
    `${who.name}'s ask on ${owner.name}`,
  );
  const key = requests[0].requesterKey;
  await ok(owner.store.respond(folderId, key, true, "member"));
  return key;
}

interface OpenOptions {
  key: string;
  albumKey: Uint8Array | undefined;
}

function open(peer: Peer, options: OpenOptions): Promise<Drive> {
  return ok(peer.drives.open(options.key, { timeoutMs: 10_000, albumKey: options.albumKey }));
}

/** The photo and preview paths the writer's own drive lists, by file name stem order. */
async function pathsOn(drive: Drive, count: number) {
  const photos: string[] = [];
  await eventually(
    async () => {
      photos.length = 0;
      for await (const e of drive.list("/photos")) photos.push(e.path);
      return photos.length;
    },
    (n) => n >= count,
    "the photos listed",
  );
  photos.sort((a, b) => a.localeCompare(b));
  return photos.map((photo) => ({ photo, thumb: photo.replace("/photos/", "/thumbs/") }));
}

/** What Ben's own node gets from `path` once it knows the entry: the old keys, no app. */
async function ask(drive: Drive, path: string) {
  await eventually(
    async () => {
      await drive.update();
      for await (const e of drive.list("/photos")) if (e.path === path) return true;
      for await (const e of drive.list("/thumbs")) if (e.path === path) return true;
      return false;
    },
    (known) => known,
    `${path} known`,
    10_000,
  );
  return drive.download(path, { timeoutMs: 8_000 });
}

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

  it("a phone that was off at the Remove clears the old drive when it follows, though the Admin's phone restarted first", async () => {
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
    await eventually(
      () => albumIn(cy.store, shareKey),
      (a) => a?.role === "member",
      "Cy a member of the album",
      30_000,
    );

    const [, two] = await pathsOn(
      await open(ada, { key: shareKey, albumKey: albumKeyOn(ada, shareKey) }),
      2,
    );
    const oldOnBen = await open(ben, { key: shareKey, albumKey: albumKeyOn(ben, shareKey) });
    await pathsOn(oldOnBen, 2);
    const oldOnCy = await open(cy, { key: shareKey, albumKey: albumKeyOn(cy, shareKey) });
    expect(await ask(oldOnCy, two!.photo)).toBe("here");

    await cy.stop();
    await ok(ada.store.removeMember(folderId, benKey));
    await eventually(
      async () => ada.events.some((e) => e.event === "move.cleared" && e.fields.why === "moved"),
      Boolean,
      "Ada to clear the old drive",
      60_000,
    );
    await ada.stop();

    const cyBack = await net.peer("Cy", cy.storageDir);
    await net.peer("Ada", ada.storageDir);
    await eventually(
      async () =>
        cyBack.events.some((e) => e.event === "move.cleared" && e.fields.why === "followed"),
      Boolean,
      "Cy, back after the Remove, a member on the new key",
      60_000,
    );

    await addPhoto(cyBack, side.folder.id, "control.jpg", 70);
    const sideOnCy = await open(cyBack, {
      key: side.folder.shareKey,
      albumKey: albumKeyOn(cyBack, side.folder.shareKey),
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
    expect(await ask(oldOnBen, two!.photo)).toBe("timedOut");
    // The waits above can add up to ~3 min on a loaded runner; the timeout must cover them.
  }, 240_000);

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

  it("after a handover then a Remove, no old key opens a photo the removed phone never opened", async () => {
    const net = await realNet();
    nets.push(net);
    const ada = await net.peer("Ada");
    const ben = await net.peer("Ben");
    const cy = await net.peer("Cy");
    const dee = await net.peer("Dee");

    const created = await ok(ada.store.createFolder("Summer"));
    const { id: folderId, shareKey, invite } = created.folder;
    await ok(ada.store.setActive(folderId));
    const benKey = await letIn(ada, ben, folderId, invite!.code);
    const cyKey = await letIn(ada, cy, folderId, invite!.code);
    await letIn(ada, dee, folderId, invite!.code);
    const side = await ok(cy.store.createFolder("Side"));
    await letIn(cy, ben, side.folder.id, side.folder.invite!.code);
    await letIn(cy, dee, side.folder.id, side.folder.invite!.code);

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

    await ok(ben.store.removeMember(benAlbum.id, cyKey));
    const moved = (await ben.store.folders()).folders.find((f) => f.id === benAlbum.id)!;
    expect(moved.shareKey).not.toBe(shareKey);
    await eventually(
      async () => (await dee.store.folders()).folders.find((f) => f.id === deeAlbum.id)?.shareKey,
      (key) => key === moved.shareKey,
      "Dee on the new key",
      90_000,
    );
    const cleared = (peer: Peer, drive: string) =>
      peer.events.some((e) => e.event === "move.cleared" && e.fields.drive === drive.slice(0, 8));
    await eventually(
      async () => [cleared(ben, shareKey), cleared(ben, oldB0), cleared(dee, shareKey)].join(),
      (r) => r === "true,true,true",
      "Ben and Dee to clear the old drives",
      60_000,
    );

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
  it("a staying phone restarted right after following still clears the old Admin drive", async () => {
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

    // Dee's phone stops before it can open Ada's old drive to clear it.
    const realOpen0 = dee.drives.open.bind(dee.drives);
    let releaseGate: (v: [Error, null]) => void = () => {};
    const gate = new Promise<[Error, null]>((resolve) => (releaseGate = resolve));
    (dee.drives as { open: typeof realOpen0 }).open = (async (key, o) => {
      if (key !== shareKey) return realOpen0(key, o);
      return gate;
    }) as typeof realOpen0;
    await ok(ben.store.removeMember(benAlbum.id, cyKey));
    const moved = (await ben.store.folders()).folders.find((f) => f.id === benAlbum.id)!;
    expect(moved.shareKey).not.toBe(shareKey);
    await eventually(
      async () => (await dee.store.folders()).folders.find((f) => f.id === deeAlbum.id)?.shareKey,
      (key) => key === moved.shareKey,
      "Dee on the new key",
      90_000,
    );
    expect(cleared0(dee, shareKey)).toBe(false);
    releaseGate([new Error("phone stopped"), null]);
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

  it("a staying phone whose old Admin drive did not open in time clears it at the next start", async () => {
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

    // Dee's phone cannot open Ada's old drive in time while following the Remove.
    const realOpen = dee.drives.open.bind(dee.drives);
    let adaOpens = 0;
    (dee.drives as { open: typeof realOpen }).open = (async (key, o) => {
      if (key !== shareKey) return realOpen(key, o);
      adaOpens++;
      return [new Error("open timed out"), null];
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
      async () => adaOpens,
      (n) => n > 0,
      "Dee trying to open Ada's old drive",
      90_000,
    );
    await new Promise((r) => setTimeout(r, 10_000));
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
