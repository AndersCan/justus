/**
 * Ada removes Cy and her app closes before the album has moved to a new key. On her next start the
 * move is finished. Real Corestore and Hyperswarm: what Cy's old key opens is a question for real drives.
 */
import { afterEach, expect, it } from "vite-plus/test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { Peer } from "./p2p-scenarios.ts";
import { eventually, type Net, realNet } from "./real-peers.ts";

const nets: Net[] = [];
afterEach(async () => {
  for (const net of nets.splice(0)) await net.destroy();
});

async function ok<T>(result: Promise<readonly [{ message: string } | null, T | null]>): Promise<T> {
  const [err, value] = await result;
  if (err) throw new Error(err.message);
  return value as T;
}

/** `who` asks with the owner's invite and is let in as a Collaborator; returns the asker's key. */
async function letIn(owner: Peer, who: Peer, album: { id: string; code: string }) {
  const owned = (owner.store.debugState() as { identityDrive: string }).identityDrive;
  await ok(who.store.ask({ code: album.code, owner: owned }));
  const { requests } = await eventually(
    () => owner.store.requests(),
    (r) => r.requests.some((q) => q.requesterName === who.name),
    `${who.name}'s ask on ${owner.name}`,
  );
  const key = requests.find((q) => q.requesterName === who.name)!.requesterKey;
  await ok(owner.store.respond(album.id, key, true, "member"));
  await eventually(
    async () => (await who.store.folders()).folders[0]?.role,
    (role) => role === "member",
    `${who.name} a Collaborator`,
    60_000,
  );
  return key;
}

function savedMoveOwed(peer: Peer): string[] | undefined {
  const saved = JSON.parse(readFileSync(join(peer.storageDir, "justus.json"), "utf8"));
  return saved.folders[0].moveOwed;
}

async function namesOn(peer: Peer): Promise<string[]> {
  const photos = await peer.store.list({ all: true });
  const names = photos.map((photo) => photo.name);
  return names.toSorted();
}

async function shareKeyOn(peer: Peer): Promise<string | undefined> {
  return (await peer.store.folders()).folders[0]?.shareKey;
}

/** `admin` removes `memberKey`, and the app closes when the album is about to move. */
async function closeDuringRemove(admin: Peer, options: { albumId: string; memberKey: string }) {
  const openOwn = admin.drives.openOwn.bind(admin.drives);
  let isMoving = false;
  admin.drives.openOwn = (...args: Parameters<typeof openOwn>) => {
    if (!args[0]?.includes("/m1-")) return openOwn(...args);
    isMoving = true;
    return new Promise(() => {});
  };
  void admin.store.removeMember(options.albumId, options.memberKey);
  await eventually(
    async () => isMoving,
    (moving) => moving,
    "the Remove at its move",
    30_000,
  );
  await admin.stop();
  expect(savedMoveOwed(admin)).toEqual([options.memberKey]);
}

/** Ada's album with a photo of hers and one of Ben's. She removed Cy, and her app closed before the album had moved. */
async function cutOffRemove() {
  const net = await realNet();
  nets.push(net);
  const [ada, ben, cyrus] = [await net.peer("Ada"), await net.peer("Ben"), await net.peer("Cy")];
  const { folder } = await ok(ada.store.createFolder("Summer"));
  const album = { id: folder.id, code: folder.invite!.code };
  await letIn(ada, ben, album);
  const cyrusKey = await letIn(ada, cyrus, album);
  await ok(ada.store.addBytes("ada.jpg", Buffer.alloc(100_000, 1), folder.id));
  const bensId = (await ben.store.folders()).folders[0]!.id;
  await ok(ben.store.addBytes("ben.jpg", Buffer.alloc(100_000, 2), bensId));
  for (const peer of [ada, ben, cyrus]) {
    await eventually(
      () => namesOn(peer),
      (names) => names.length === 2,
      `both photos on ${peer.name}`,
      60_000,
    );
  }
  await closeDuringRemove(ada, { albumId: folder.id, memberKey: cyrusKey });
  return { net, ada, ben, cyrus, cyrusKey, albumId: folder.id, oldKey: folder.shareKey };
}

/** Whether the album key `peer` holds for the drive `driveKey` opens a file with `bytes` on it. */
async function opensPhoto(
  peer: Peer,
  options: { driveKey: string; heldFor: string; bytes: Buffer },
) {
  const [openErr, drive] = await peer.drives.open(options.driveKey, {
    timeoutMs: 10_000,
    albumKey: peer.albumKeyOf(options.heldFor),
  });
  if (openErr) return false;
  const deadline = Date.now() + 10_000;
  while (Date.now() < deadline) {
    await Promise.race([drive.update().catch(() => {}), new Promise((r) => setTimeout(r, 1_000))]);
    try {
      for await (const entry of drive.list("/photos", { wait: false })) {
        if (entry.size !== options.bytes.length) continue;
        if ((await drive.download(entry.path, { timeoutMs: 5_000 })) === "here") return true;
      }
    } catch {
      // a part of the list is not here yet, or cannot be read with this key
    }
    await new Promise((r) => setTimeout(r, 200));
  }
  return false;
}

it("Cy's phone cannot open a photo added after the start that follows a cut-off Remove", async () => {
  const { net, ada, ben, cyrus, albumId, oldKey } = await cutOffRemove();
  const adaAgain = await net.peer("Ada", ada.storageDir);
  await eventually(
    async () => adaAgain.events.some((e) => e.event === "move.owedDone"),
    (done) => done,
    "the owed move",
    20_000,
  ).catch(() => {});

  const later = Buffer.alloc(123_456, 9);
  await ok(adaAgain.store.addBytes("later.jpg", later, albumId));
  await eventually(
    () => namesOn(ben),
    (names) => names.includes("later.jpg"),
    "later.jpg on Ben",
    60_000,
  );

  const albumDrive = (await shareKeyOn(adaAgain)) ?? "";
  expect(await opensPhoto(ben, { driveKey: albumDrive, heldFor: albumDrive, bytes: later })).toBe(
    true,
  );
  expect(await opensPhoto(cyrus, { driveKey: oldKey, heldFor: oldKey, bytes: later })).toBe(false);
  expect(await opensPhoto(cyrus, { driveKey: albumDrive, heldFor: oldKey, bytes: later })).toBe(
    false,
  );
  expect(await namesOn(cyrus)).not.toContain("later.jpg");
}, 240_000);

it("the owed move is finished with every other phone off, and Ben then sees every photo", async () => {
  const { net, ada, ben, cyrus, albumId, oldKey } = await cutOffRemove();
  await ben.stop();
  await cyrus.stop();
  const adaAgain = await net.peer("Ada", ada.storageDir);
  const newKey = await eventually(
    () => shareKeyOn(adaAgain),
    (key) => key !== undefined && key !== oldKey,
    "the album on a new key",
    45_000,
  );
  expect(savedMoveOwed(adaAgain)).toBeUndefined();
  expect(await namesOn(adaAgain)).toEqual(["ada.jpg", "ben.jpg"]);
  await ok(adaAgain.store.addBytes("later.jpg", Buffer.alloc(123_456, 9), albumId));

  const benAgain = await net.peer("Ben", ben.storageDir);
  await eventually(
    () => shareKeyOn(benAgain),
    (key) => key === newKey,
    "Ben on the new key",
    90_000,
  );
  for (const peer of [adaAgain, benAgain]) {
    await eventually(
      () => namesOn(peer),
      (names) => names.join() === "ada.jpg,ben.jpg,later.jpg",
      `every photo on ${peer.name}`,
      60_000,
    );
  }
  const cyAgain = await net.peer("Cy", cyrus.storageDir);
  await eventually(
    async () => (await cyAgain.store.folders()).folders[0]?.notice?.kind,
    (kind) => kind === "removed",
    "Cy told of the Remove",
    60_000,
  );
}, 300_000);

it("in an album handed to Ben, the owed move keeps the first Admin's photos while her phone is off", async () => {
  const net = await realNet();
  nets.push(net);
  const ada = await net.peer("Ada");
  const ben = await net.peer("Ben");
  const cyrus = await net.peer("Cy");
  const dee = await net.peer("Dee");
  const { folder } = await ok(ada.store.createFolder("Summer"));
  const album = { id: folder.id, code: folder.invite!.code };
  const benKey = await letIn(ada, ben, album);
  const cyrusKey = await letIn(ada, cyrus, album);
  await letIn(ada, dee, album);
  await ok(ada.store.addBytes("ada.jpg", Buffer.alloc(100_000, 1), folder.id));
  await ok(ada.store.handOver(folder.id, benKey));
  await eventually(
    async () => (await ada.store.folders()).folders.length,
    (n) => n === 0,
    "the album left Ada's phone",
    60_000,
  );
  await ada.stop();
  const onBen = await eventually(
    async () => (await ben.store.folders()).folders[0],
    (f) => f?.role === "creator",
    "Ben the Admin",
    60_000,
  );
  await ok(ben.store.addBytes("ben.jpg", Buffer.alloc(100_000, 2), onBen!.id));
  const oldKey = onBen!.shareKey;
  await closeDuringRemove(ben, { albumId: onBen!.id, memberKey: cyrusKey });
  await cyrus.stop();
  await dee.stop();

  const benAgain = await net.peer("Ben", ben.storageDir);
  const newKey = await eventually(
    () => shareKeyOn(benAgain),
    (key) => key !== undefined && key !== oldKey,
    "the album on a new key",
    60_000,
  );
  const deeAgain = await net.peer("Dee", dee.storageDir);
  await eventually(
    () => shareKeyOn(deeAgain),
    (key) => key === newKey,
    "Dee on the new key",
    90_000,
  );
  for (const peer of [benAgain, deeAgain]) {
    await eventually(
      () => namesOn(peer),
      (names) => names.join() === "ada.jpg,ben.jpg",
      `both photos on ${peer.name}`,
      60_000,
    );
  }
}, 300_000);
