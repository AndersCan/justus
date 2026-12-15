/**
 * Per-member presence: a swarm connection is mapped to a member through the
 * swarm key each device publishes in its drive's `/device.json`, so the status
 * reports who is reachable (not just how many connections exist).
 */
import { describe, it, expect } from "vite-plus/test";
import { createPhotoStore } from "../src/photo-store.ts";
import { createFakeHub, type FakeHub } from "./fakes/fake-world.ts";
import { fakeStoreDeps, joinThroughAsk, peerPhone } from "./fakes/fake-store-deps.ts";

function buildStore(name: string, hub: FakeHub, changes: string[] = []) {
  const deps = fakeStoreDeps({
    hub,
    deviceName: name,
    onChanged: (c) => changes.push(c.cause),
  });
  const store = createPhotoStore(deps);
  const topic = () =>
    deps.drives.discoveryKeyOf((store.debugState() as { identityDrive: string }).identityDrive);
  return { store, deps, topic };
}

const waitFor = async (check: () => Promise<boolean>) => {
  for (let i = 0; i < 50; i++) {
    if (await check()) return;
    await new Promise((r) => setTimeout(r, 10));
  }
  throw new Error("condition not met");
};

describe("member presence", () => {
  it("marks a member connected while its swarm connection is open, then records last seen", async () => {
    const hub = createFakeHub();
    const adminChanges: string[] = [];
    const admin = buildStore("Maya", hub, adminChanges);
    const member = buildStore("Nils", hub);
    await admin.store.ready();
    await member.store.ready();

    const folder = (await admin.store.createFolder("Trip"))[1]!.folder;
    await joinThroughAsk(admin.store, folder.id, member.store, folder.shareKey);

    // Joining through an ask already opens a connection to the Admin's
    // identity topic, so the Admin is connected from the start. The swarm
    // connection below is then observed as a new connection after it closes.
    const before = (await member.store.status()).members;
    expect(before.find((m: { admin: boolean }) => m.admin)).toMatchObject({
      name: "Maya",
      connected: true,
    });
    expect(before.find((m: { admin: boolean }) => !m.admin)).toMatchObject({
      name: "Nils",
      connected: true,
    });

    // The Admin's own network meets the member, so the connection carries the
    // swarm key the Admin published in /device.json.
    admin.deps.network.join(member.topic(), { server: false });
    await waitFor(
      async () =>
        (await member.store.status()).members.find((m: { admin: boolean }) => m.admin)
          ?.connected === true,
    );

    await admin.deps.network.close();
    await waitFor(
      async () =>
        (await member.store.status()).members.find((m: { admin: boolean }) => m.admin)
          ?.connected === false,
    );
    const after = (await member.store.status()).members.find((m: { admin: boolean }) => m.admin)!;
    expect(after.connected).toBe(false);
    expect(after.lastSeenAt).toBeGreaterThan(0);

    await admin.store.close();
    await member.store.close();
  });

  it("pushes a presence change when a connection opens", async () => {
    const changes: string[] = [];
    const hub = createFakeHub();
    const { store, topic } = buildStore("Maya", hub, changes);
    await store.ready();
    await store.createFolder("Trip");
    peerPhone(hub, { identityKey: "9".repeat(64) }).meet(topic());
    await waitFor(async () => changes.includes("presence"));
    expect(changes).toContain("presence");
    await store.close();
  });

  it("pushes a holders change when a friend's phone connects and when it drops", async () => {
    const changes: string[] = [];
    const hub = createFakeHub();
    const { store, topic } = buildStore("Maya", hub, changes);
    await store.ready();
    await store.createFolder("Trip");
    const phone = peerPhone(hub, { identityKey: "9".repeat(64) });
    phone.meet(topic());
    await waitFor(async () => changes.includes("holders"));
    changes.length = 0;
    await phone.network.close();
    await waitFor(async () => changes.includes("holders"));
    await store.close();
  });

  it("pushes a holders change once a connected friend's phone is recognised", async () => {
    const hub = createFakeHub();
    const changes: string[] = [];
    const admin = buildStore("Maya", hub);
    const member = buildStore("Nils", hub, changes);
    await admin.store.ready();
    await member.store.ready();
    const folder = (await admin.store.createFolder("Trip"))[1]!.folder;
    await joinThroughAsk(admin.store, folder.id, member.store, folder.shareKey);

    // The connection opens before the Admin's swarm key is read from
    // /device.json, so only the push after that read sees him connected.
    admin.deps.network.join(member.topic(), { server: false });
    await waitFor(
      async () =>
        (await member.store.status()).members.find((m: { admin: boolean }) => m.admin)
          ?.connected === true,
    );
    await waitFor(async () => changes.lastIndexOf("holders") > changes.lastIndexOf("presence"));

    await admin.store.close();
    await member.store.close();
  });

  it("lets the Admin remove an approved member", async () => {
    const hub = createFakeHub();
    const admin = buildStore("Maya", hub);
    const member = buildStore("Nils", hub);
    await admin.store.ready();
    await member.store.ready();
    const folder = (await admin.store.createFolder("Trip"))[1]!.folder;
    await joinThroughAsk(admin.store, folder.id, member.store, folder.shareKey);
    const memberKey = (await member.store.status()).members.find(
      (m: { admin: boolean }) => !m.admin,
    )!.key;

    // joinThroughAsk has already approved the member through the Admin.
    expect((await admin.store.status()).members.map((m: { key: string }) => m.key)).toContain(
      memberKey,
    );

    // Only the Admin may remove; the member's own attempt is refused.
    expect((await member.store.removeMember(folder.id, memberKey))[0]).not.toBeNull();
    expect((await admin.store.removeMember(folder.id, memberKey))[0]).toBeNull();
    expect((await admin.store.status()).members.map((m: { key: string }) => m.key)).not.toContain(
      memberKey,
    );

    await admin.store.close();
    await member.store.close();
  });
});
