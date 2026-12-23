/**
 * A friend offered an album can only be let in through the connection that
 * proves the friend's identity. A connection which only claims that identity
 * gets nothing, and the real friend, once it connects, gets in.
 */
import { describe, it, expect } from "vite-plus/test";
import { createPhotoStore } from "../src/photo-store.ts";
import { createFakeHub, addFakeNode, setFakeNodeConnected } from "./fakes/fake-world.ts";
import {
  FakeLoopbackServer,
  fakeStoreDeps,
  joinAsMember,
  peerPhone,
  restarted,
} from "./fakes/fake-store-deps.ts";

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

async function until(done: () => boolean | Promise<boolean>, ms = 4_000): Promise<void> {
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

describe("a friend offered an album, claimed on a connection", () => {
  it("is not let in by a connection that only claims the friend, and is once the friend proves it", async () => {
    const hub = createFakeHub();
    const admin = phone(hub, "Anna");
    const ben = phone(hub, "Ben");
    const kim = phone(hub, "Kim");
    for (const p of [admin, ben, kim]) await p.store.ready();
    // Kim knows the Admin as a friend, so Kim's phone takes the invite.
    const adminIdentity = identityOf(admin);
    kim.deps.isFriend = (identity) => identity === adminIdentity;
    const created = await admin.store.createFolder("Trip");
    const folderId = created[1]!.folder.id;
    const shareKey = created[1]!.folder.shareKey;
    await joinAsMember(admin.store, folderId, ben.store, shareKey);
    expect((await admin.store.offerAlbum(folderId, identityOf(kim), "reader"))[0]).toBeNull();
    await until(async () => (await kim.store.folders()).offers.length === 1);
    const card = (await kim.store.folders()).offers[0]!;

    // The Admin is away while Kim taps Join, so Kim's request waits in its drive.
    await admin.store.close();
    setFakeNodeConnected({ hub, node: kim.node, connected: false });
    expect((await kim.store.joinOffer(card.code, card.owner))[0]).toBeNull();

    // The Admin is back, and a stranger connects claiming Kim's identity.
    const back = createPhotoStore(restarted(admin.deps));
    await back.ready();
    const stranger = peerPhone(hub, { identityKey: identityOf(kim) });
    stranger.meet(admin.deps.drives.discoveryKeyOf(adminIdentity));
    await sleep(1_500);
    const admitted = async () =>
      (await back.status()).members.some(
        (m: { identity?: string }) => m.identity === identityOf(kim),
      );
    expect(await admitted()).toBe(false);
    // Nothing from the Admin's album reaches the connection that only claims Kim.
    expect(stranger.events.filter((e) => JSON.stringify(e).includes("Trip"))).toEqual([]);

    // Kim proves itself on its own connection and is let in.
    setFakeNodeConnected({ hub, node: kim.node, connected: true });
    await until(admitted, 8_000);
    expect(await admitted()).toBe(true);
    await back.close();
    await kim.store.close();
    await ben.store.close();
  }, 30_000);
});
