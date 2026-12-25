/**
 * A friend invited before a Remove can still Join after it, on the same card. When the album
 * itself moves to a new key, the Admin's phone keeps the invite open through the card's code.
 */
import { describe, it, expect } from "vite-plus/test";
import { join } from "node:path";
import { createPhotoStore } from "../src/photo-store.ts";
import { createFakeHub, addFakeNode, setFakeNodeConnected } from "./fakes/fake-world.ts";
import {
  FakeLoopbackServer,
  fakeStoreDeps,
  joinAsMember,
  restarted,
} from "./fakes/fake-store-deps.ts";
import { moveAlbum } from "./fakes/move-album.ts";

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

async function until(done: () => boolean | Promise<boolean>, ms = 3_000): Promise<void> {
  for (let waited = 0; waited < ms && !(await done()); waited += 20) await sleep(20);
}

function phone(hub: ReturnType<typeof createFakeHub>, deviceName: string) {
  const node = addFakeNode(hub);
  setFakeNodeConnected({ hub, node, connected: true });
  const server = new FakeLoopbackServer();
  const deps = fakeStoreDeps({ hub, node, deviceName, server });
  return { deps, node, server, store: createPhotoStore(deps) };
}

const identityOf = (s: { store: { debugState(): unknown } }) =>
  (s.store.debugState() as { identityDrive: string }).identityDrive;

type Phone = ReturnType<typeof phone>;

/** Whose phones this one is connected to now. */
const connectedTo = (s: { store: { debugState(): unknown } }) =>
  (s.store.debugState() as { connections: { identityKey?: string }[] }).connections.map(
    ({ identityKey }) => identityKey,
  );

/** Anna's "Trip" with Ben and Nils as Collaborators; Kim, Anna's friend, holds a Viewer invite. */
async function scene() {
  const hub = createFakeHub();
  const admin = phone(hub, "Anna");
  const ben = phone(hub, "Ben");
  const nils = phone(hub, "Nils");
  let kim = phone(hub, "Kim");
  (kim.deps as { isFriend?: (id: string) => boolean }).isFriend = (id) => id === identityOf(admin);
  for (const p of [admin, ben, nils, kim]) await p.store.ready();
  const created = await admin.store.createFolder("Trip");
  const folderId = created[1]!.folder.id;
  const shareKey = created[1]!.folder.shareKey;
  const keys = {
    ben: await joinAsMember(admin.store, folderId, ben.store, shareKey),
    nils: await joinAsMember(admin.store, folderId, nils.store, shareKey),
  };
  await until(async () => {
    const m = (await admin.store.status()).members;
    return m.length === 3 && m.every((x: { identity?: string }) => x.identity !== undefined);
  });
  expect((await admin.store.offerAlbum(folderId, identityOf(kim), "reader"))[0]).toBeNull();
  const invited = () =>
    (admin.store.debugState() as { folders: { invited?: string[] }[] }).folders[0]!.invited ?? [];
  await until(
    async () => (await kim.store.folders()).offers.length === 1 && invited().length === 1,
  );
  const card = async () => (await kim.store.folders()).offers[0]!;
  function saved() {
    return JSON.parse(
      admin.deps.fs.readFileSync(join(admin.deps.storageDir, "justus.json"), "utf8"),
    );
  }
  function record() {
    return saved().folders.find((f: { id: string }) => f.id === folderId);
  }
  const trip = async (p: Phone) => (await p.store.folders()).folders.find((f) => f.name === "Trip");
  const adminShareKey = async () => (await trip(admin))!.shareKey;
  const close = async () => {
    for (const p of [admin, ben, nils, kim]) await p.store.close();
  };
  return {
    hub,
    admin,
    ben,
    nils,
    folderId,
    keys,
    invited,
    card,
    record,
    trip,
    adminShareKey,
    close,
    get kim() {
      return kim;
    },
    set kim(p: Phone) {
      kim = p;
    },
  };
}

async function joinsByCard(s: Awaited<ReturnType<typeof scene>>, ms = 8_000) {
  const card = await s.card();
  expect((await s.kim.store.joinOffer(card.code, card.owner))[0]).toBeNull();
  const want = await s.adminShareKey();
  await until(async () => (await s.trip(s.kim))?.shareKey === want, ms);
  return want;
}

describe("a friend invited before a Remove", () => {
  it("taps Join after the Remove and gets in", async () => {
    const s = await scene();
    expect((await s.admin.store.removeMember(s.folderId, s.keys.ben))[0]).toBeNull();
    const want = await joinsByCard(s);
    const album = await s.trip(s.kim);
    expect(album?.shareKey).toBe(want);
    expect(album?.pending).toBeFalsy();
    expect(album?.role).toBe("reader");
    await until(async () => (await s.kim.store.folders()).offers.length === 0);
    expect((await s.kim.store.folders()).offers).toHaveLength(0);
    await until(() => s.invited().length === 0);
    expect(s.invited()).toHaveLength(0);
    expect(s.record().heldAsks?.[identityOf(s.kim)]).toBeUndefined();
    await s.close();
  });

  it("tapped Join while away and gets in after a Remove", async () => {
    const s = await scene();
    const card = await s.card();
    await s.kim.store.close();
    setFakeNodeConnected({ hub: s.hub, node: s.kim.node, connected: false });
    s.kim = {
      ...s.kim,
      ...(() => {
        const deps = restarted(s.kim.deps);
        return { deps, store: createPhotoStore(deps) };
      })(),
    };
    await s.kim.store.ready();
    expect((await s.kim.store.joinOffer(card.code, card.owner))[0]).toBeNull();
    expect((await s.admin.store.removeMember(s.folderId, s.keys.ben))[0]).toBeNull();
    setFakeNodeConnected({ hub: s.hub, node: s.kim.node, connected: true });
    const want = await s.adminShareKey();
    await until(async () => (await s.trip(s.kim))?.shareKey === want, 10_000);
    expect((await s.trip(s.kim))?.shareKey).toBe(want);
    await s.close();
  });

  it("stays invited across a restart of the Admin's phone", async () => {
    const s = await scene();
    expect((await s.admin.store.removeMember(s.folderId, s.keys.ben))[0]).toBeNull();
    await s.admin.store.close();
    const deps = restarted(s.admin.deps);
    const store = createPhotoStore(deps);
    (s.admin as { store: unknown }).store = store;
    await store.ready();
    const want = await joinsByCard(s);
    expect((await s.trip(s.kim))?.shareKey).toBe(want);
    await s.close();
  });

  it("still gets in on the first card after a second Remove", async () => {
    const s = await scene();
    const card = await s.card();
    expect((await s.admin.store.removeMember(s.folderId, s.keys.ben))[0]).toBeNull();
    expect((await s.admin.store.removeMember(s.folderId, s.keys.nils))[0]).toBeNull();
    expect((await s.card()).code).toBe(card.code);
    const want = await joinsByCard(s);
    expect((await s.trip(s.kim))?.shareKey).toBe(want);
    await s.close();
  });
});

describe("a friend invited before the album moves", () => {
  it("gets in on the new key with the card from before", async () => {
    const s = await scene();
    const card = await s.card();
    const next = await moveAlbum(s.admin, s);
    expect(s.record().heldAsks[identityOf(s.kim)]).toBe(card.code);
    expect(await joinsByCard(s)).toBe(next);
    expect((await s.trip(s.kim))?.shareKey).toBe(next);
    await until(() => s.record().heldAsks === undefined);
    expect(s.record().heldAsks).toBeUndefined();
    await s.close();
  });

  it("is not the only one who can use the old code: a stranger still hears it no longer works", async () => {
    const s = await scene();
    const card = await s.card();
    const stranger = phone(s.hub, "Carl");
    await stranger.store.ready();
    await moveAlbum(s.admin, s);
    await stranger.store.ask({
      code: card.code,
      owner: identityOf(s.admin),
    });
    const status = () =>
      (stranger.store.debugState() as { asks: { status: string }[] }).asks[0]?.status;
    await until(() => status() === "linkOff", 5_000);
    expect(status()).toBe("linkOff");
    await stranger.store.close();
    await s.close();
  });
});

describe("a held friend invite after the album moves", () => {
  it("is dropped when the Admin takes the invite back", async () => {
    const s = await scene();
    await moveAlbum(s.admin, s);
    expect(s.record().heldAsks?.[identityOf(s.kim)]).toBeDefined();
    const card = await s.card();
    // The move restarted the Admin's phone, and a take-back only reaches a phone it is connected to.
    await until(() => connectedTo(s.admin).includes(identityOf(s.kim)));
    expect((await s.admin.store.takeBackOffer(s.folderId, identityOf(s.kim)))[0]).toBeNull();
    expect(s.record().heldAsks).toBeUndefined();
    await until(async () => (await s.kim.store.folders()).offers.length === 0);
    expect((await s.kim.store.folders()).offers).toHaveLength(0);
    const joined = await s.kim.store.joinOffer(card.code, card.owner);
    expect(joined[0]?.code).toBe("justus.photos/offer-gone");
    await s.close();
  });

  it("is dropped when the Admin turns off links", async () => {
    const s = await scene();
    await moveAlbum(s.admin, s);
    expect(s.record().heldAsks?.[identityOf(s.kim)]).toBeDefined();
    expect((await s.admin.store.turnOffInvite(s.folderId))[0]).toBeNull();
    expect(s.record().heldAsks).toBeUndefined();
    await until(async () => (await s.kim.store.folders()).offers.length === 0);
    await s.close();
  });

  it("is never kept for the person removed, even if they also hold an invite", async () => {
    const s = await scene();
    const benId = identityOf(s.ben);
    const offered = await s.admin.store.offerAlbum(s.folderId, benId, "reader");
    expect(offered[0]).toBeNull();
    await until(() => s.invited().includes(benId));
    expect(s.invited()).toContain(benId);
    expect((await s.admin.store.removeMember(s.folderId, s.keys.ben))[0]).toBeNull();
    await moveAlbum(s.admin, s);
    expect(s.record().heldAsks?.[benId]).toBeUndefined();
    expect(s.record().heldAsks?.[identityOf(s.kim)]).toBeDefined();
    await s.close();
  });
});
