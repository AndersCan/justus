/**
 * After a Remove the album is on new drives, and each Collaborator's phone copies its own photos
 * over. A photo deleted during that time stays deleted. Real Corestore and Hyperswarm.
 */
import { afterEach, describe, expect, it } from "vite-plus/test";
import { albumKeyOn, eventually, realNet, type Net } from "./real-peers.ts";
import { albumIn, type Peer } from "./p2p-scenarios.ts";
import { ok, addPhoto, letIn, open } from "./p2p-old-drives.helpers.ts";
import type { Drive } from "../src/ports/drive-store.ts";

const nets: Net[] = [];
afterEach(async () => {
  for (const net of nets.splice(0)) await net.destroy();
});

const NAMES = ["one.jpg", "two.jpg", "three.jpg"];

/** Stops each photo copy of a peer until it is let through, one at a time. */
function holdCopies(peer: Peer) {
  const waiting: { path: string; go: () => void }[] = [];
  const held = new WeakSet<Drive>();
  let isOpen = false;
  /** While set, the lists of members on every other album read as not here yet. */
  let listedOnlyOn: string | undefined;
  /** Counts the reads of the delete list by a copy; while set, they run out of time. */
  let unreadLists: number | undefined;
  function hold(drive: Drive): Drive {
    if (held.has(drive)) return drive;
    held.add(drive);
    const copyTo = drive.copyTo.bind(drive);
    drive.copyTo = async (path, to, opts) => {
      if (!isOpen && path.startsWith("/photos/")) {
        await new Promise<void>((go) => waiting.push({ path, go }));
      }
      return copyTo(path, to, opts);
    };
    const readSmall = drive.readSmall.bind(drive);
    drive.readSmall = async (path, ...rest) => {
      const isCopysRead = path === "/removed.json" && rest[1]?.timeoutMs === 2_000;
      if (unreadLists !== undefined && isCopysRead) {
        unreadLists++;
        throw new Error("read timed out");
      }
      const isLate = listedOnlyOn !== undefined && drive.key !== listedOnlyOn;
      return isLate && path === "/members.json" ? undefined : readSmall(path, ...rest);
    };
    return drive;
  }
  const { drives } = peer;
  const openOwn = drives.openOwn.bind(drives);
  drives.openOwn = async (...args) => hold(await openOwn(...args));
  const openAny = drives.open.bind(drives);
  drives.open = async (...args) => {
    const [err, drive] = await openAny(...args);
    return err ? [err, null] : [null, hold(drive)];
  };
  return {
    /** The id of the photo whose copy waits now. */
    async next(): Promise<string> {
      const [first] = await eventually(
        () => Promise.resolve(waiting),
        (w) => w.length > 0,
        "a photo copy waiting",
        30_000,
      );
      return first!.path.slice("/photos/".length).split(".")[0]!;
    },
    membersOnlyOn(shareKey: string | undefined) {
      listedOnlyOn = shareKey;
    },
    loseLists() {
      unreadLists = 0;
    },
    unreadLists: () => unreadLists,
    letOneThrough: () => waiting.shift()?.go(),
    letAllThrough() {
      isOpen = true;
      for (const { go } of waiting.splice(0)) go();
    },
  };
}

async function idsOn(drive: Drive, dir: "/photos" | "/thumbs"): Promise<string[]> {
  const ids: string[] = [];
  for await (const e of drive.list(dir)) ids.push(e.path.slice(dir.length + 1).split(".")[0]!);
  return ids.toSorted((a, b) => a.localeCompare(b));
}

async function listed(peer: Peer): Promise<string[]> {
  const photos = await peer.store.list({ all: true });
  return photos.map((p) => p.id).toSorted((a, b) => a.localeCompare(b));
}

/** Ada's album with Ben and Cy, Cy's three photos in it; then Ada removes Ben, and Cy's phone follows with its first copy held. With `isListedLate`, Cy's phone follows before it can read the new album's list of members. */
async function moving({ isListedLate = false } = {}) {
  const net = await realNet();
  nets.push(net);
  const ada = await net.peer("Ada");
  const ben = await net.peer("Ben");
  const cy = await net.peer("Cy");
  const copies = holdCopies(cy);
  const { folder } = await ok(ada.store.createFolder("Trip"));
  const { id: folderId, shareKey, invite } = folder;
  const benKey = await letIn(ada, ben, folderId, invite!.code);
  const cyOld = await letIn(ada, cy, folderId, invite!.code);
  const joined = await eventually(
    () => albumIn(cy.store, shareKey),
    (a) => a?.role === "member",
    "Cy a member of the album",
    30_000,
  );
  for (const [i, name] of NAMES.entries()) await addPhoto(cy, joined!.id, name, 10 + i * 20);
  const all = await eventually(
    () => listed(ada),
    (ids) => ids.length === NAMES.length,
    "Cy's photos on Ada's phone",
    30_000,
  );
  if (isListedLate) copies.membersOnlyOn(shareKey);
  await ok(ada.store.removeMember(folderId, benKey));
  if (isListedLate) {
    const reader = await eventually(
      async () => (await cy.store.folders()).folders[0],
      (a) => a !== undefined && a.shareKey !== shareKey && a.role === "reader",
      "Cy following without the list",
      30_000,
    );
    copies.membersOnlyOn(undefined);
    const albumKey = albumKeyOn(ada, reader!.shareKey);
    await (await open(ada, { key: reader!.shareKey, albumKey })).put("/poke", Buffer.from("1"));
  }
  const first = await copies.next();
  const moved = (await cy.store.folders()).folders[0]!;
  expect(moved.shareKey).not.toBe(shareKey);
  const albumKey = albumKeyOn(cy, moved.shareKey);
  const cyAlbum = await open(cy, { key: moved.shareKey, albumKey });
  const members = await eventually(
    async () =>
      Object.keys(JSON.parse((await cyAlbum.readSmall("/members.json", 65_536)) ?? "{}").members),
    (keys) => keys.length === 1,
    "Cy on the new album's list",
    30_000,
  );
  const cyNew = await open(cy, { key: members[0]!, albumKey });
  expect(cyNew.key).not.toBe(cyOld);
  const removedOnCy = async () => (await cyAlbum.readSmall("/removed.json", 65_536)) ?? "";
  return {
    ada,
    cy,
    copies,
    first,
    all,
    cyOld,
    cyNew,
    adaAlbumId: folderId,
    cyAlbumId: moved.id,
    adaAlbum: await open(ada, { key: moved.shareKey, albumKey }),
    tellsCy: (id: string) =>
      eventually(removedOnCy, (text) => text.includes(id), "the delete on Cy's phone", 30_000),
    copiedAll: () =>
      eventually(
        () => Promise.resolve(cy.events),
        (all) => all.some((e) => e.event === "move.cleared" && e.fields.why === "own"),
        "Cy's copying to end",
        30_000,
      ),
  };
}

type Moving = Awaited<ReturnType<typeof moving>>;

/** The deleted photo is gone, and stays gone, on Cy's new drive and both screens; the other two are on all three. */
async function expectOnlyGone(m: Moving, id: string) {
  const rest = m.all.filter((other) => other !== id);
  const seen = async () => ({
    photos: await idsOn(m.cyNew, "/photos"),
    thumbs: await idsOn(m.cyNew, "/thumbs"),
    ada: await listed(m.ada),
    cy: await listed(m.cy),
  });
  const want = { photos: rest, thumbs: rest, ada: rest, cy: rest };
  const matches = (s: typeof want) => JSON.stringify(s) === JSON.stringify(want);
  await eventually(seen, matches, "only the deleted photo gone", 10_000).catch(() => {});
  expect(await seen()).toEqual(want);
  await new Promise((r) => setTimeout(r, 1_000));
  expect(await seen()).toEqual(want);
}

describe("a photo deleted while its owner's phone copies it to the album's new drives", () => {
  it("stays deleted when the Admin deletes it before it is copied", async () => {
    const m = await moving();
    await ok(m.ada.store.remove(m.first, m.adaAlbumId));
    await m.tellsCy(m.first);
    m.copies.letAllThrough();
    await m.copiedAll();
    await expectOnlyGone(m, m.first);
  }, 90_000);

  it("stays deleted when the Admin deletes a photo that waits behind another", async () => {
    const m = await moving();
    const later = m.all.find((id) => id !== m.first)!;
    await ok(m.ada.store.remove(later, m.adaAlbumId));
    await m.tellsCy(later);
    m.copies.letAllThrough();
    await m.copiedAll();
    await expectOnlyGone(m, later);
  }, 90_000);

  /** What the Admin's phone writes while the copy has not reached it: the photo's place on the old drive. */
  async function deletesOnOldDrive(m: Moving, id: string) {
    const name = `${m.cyOld}:${id}`;
    const removed = { [name]: { memberKey: m.cyOld, removedAt: Date.now() } };
    await m.adaAlbum.put("/removed.json", Buffer.from(JSON.stringify({ version: 1, removed })));
    await m.tellsCy(id);
  }

  it("stays deleted when the delete comes after its copy, while others are still copied", async () => {
    const m = await moving();
    m.copies.letOneThrough();
    expect(await m.copies.next()).not.toBe(m.first);
    await deletesOnOldDrive(m, m.first);
    m.copies.letAllThrough();
    await m.copiedAll();
    await expectOnlyGone(m, m.first);
  }, 90_000);

  it("stays deleted when the delete comes after the last copy", async () => {
    const m = await moving();
    m.copies.letAllThrough();
    await m.copiedAll();
    await deletesOnOldDrive(m, m.first);
    await expectOnlyGone(m, m.first);
  }, 90_000);

  it("stays deleted when its owner deletes it while others are still copied", async () => {
    const m = await moving();
    m.copies.letOneThrough();
    await m.copies.next();
    await ok(m.cy.store.remove(m.first, m.cyAlbumId));
    const rest = m.all.filter((id) => id !== m.first);
    for (const phone of [m.ada, m.cy]) {
      await eventually(
        () => listed(phone),
        (ids) => JSON.stringify(ids) === JSON.stringify(rest),
        `the photo gone on ${phone.name}'s phone before the others are copied`,
        10_000,
      );
    }
    m.copies.letAllThrough();
    await m.copiedAll();
    await expectOnlyGone(m, m.first);
  }, 90_000);

  it("stays deleted when its owner deletes it after the copies, while the Admin is off", async () => {
    const moved = await moving();
    await moved.ada.stop();
    moved.copies.letAllThrough();
    await moved.copiedAll();
    await ok(moved.cy.store.remove(moved.first, moved.cyAlbumId));
    const rest = moved.all.filter((id) => id !== moved.first);
    await new Promise((resolve) => setTimeout(resolve, 2_000));
    expect(await listed(moved.cy)).toEqual(rest);
    expect(await idsOn(moved.cyNew, "/photos")).toEqual(rest);
  }, 90_000);

  it("stays deleted when the phone learns only after the move that it is still a member", async () => {
    const m = await moving({ isListedLate: true });
    m.copies.letOneThrough();
    await m.copies.next();
    const later = m.all.find((id) => id !== m.first)!;
    await ok(m.ada.store.remove(later, m.adaAlbumId));
    await m.tellsCy(later);
    m.copies.letAllThrough();
    await m.copiedAll();
    await expectOnlyGone(m, later);
  }, 90_000);

  it("stays deleted when the list of deletes cannot be read during the copies", async () => {
    const m = await moving();
    m.copies.loseLists();
    await deletesOnOldDrive(m, m.first);
    m.copies.letAllThrough();
    await m.copiedAll();
    expect(m.copies.unreadLists()).toBe(1);
    await expectOnlyGone(m, m.first);
  }, 90_000);

  it("copies every photo when none is deleted", async () => {
    const m = await moving();
    m.copies.letAllThrough();
    await m.copiedAll();
    await expectOnlyGone(m, "none");
  }, 90_000);
});
