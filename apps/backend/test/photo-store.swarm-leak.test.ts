/**
 * Regression test for the swarm-topic join leak (issue #95).
 *
 * Every `joinTopic` call registers a swarm topic that must later be reclaimed.
 * Before the fix two things leaked:
 *   1. `joinTopic` only ever pushed handles into a never-shrinking array, so
 *      re-joining the same topic (e.g. a reader announcing its own-drive topic
 *      on every `join()`) accumulated a handle per call.
 *   2. `unmountRuntime` closed member drives but never left their swarm topics,
 *      and `close()` only tore down the swarm without releasing the per-topic
 *      handles it held.
 *
 * This test counts live joins and asserts they stay bounded by the number of
 * distinct topics (identity + 2 per joined folder: its drive and this
 * device's own drive in it, #195) and reach 0 on `close()`.
 */
import createTestnet from "hyperdht/testnet";
import { afterAll, beforeAll, describe, it, expect } from "vite-plus/test";
import { createHyperPeerNetwork } from "../src/adapters/hyper-peer-network.ts";
import { createPhotoStore } from "../src/photo-store.ts";
import { createP2pLog } from "../src/p2p-log.ts";
import type { PeerNetwork } from "../src/ports/peer-network.ts";
import { createFakeHub } from "./fakes/fake-world.ts";
import { fakeStoreDeps, joinThroughAsk } from "./fakes/fake-store-deps.ts";

type Debug = { joins: { extraJoins: number }[] };

/** Live topic joins of the real adapter: one per topic, plus each upgrade session. */
function activeJoins(network: PeerNetwork): number {
  const { joins } = (network as unknown as { debug(): Debug }).debug();
  return joins.length + joins.reduce((sum, j) => sum + j.extraJoins, 0);
}

/** All stores share ONE hub (so a drive opened by key resolves across stores,
 * modelling p2p replication). Every phone uses the real adapter on one testnet,
 * so an ask from the Reader reaches the creators over the swarm. */
function buildDevices(names: string[], bootstrap: string[]) {
  const hub = createFakeHub();
  const devices = names.map((name) => {
    const network = createHyperPeerNetwork({
      bootstrap,
      replicate: () => {},
      log: createP2pLog(() => {}),
    });
    const deps = fakeStoreDeps({ hub, deviceName: name, network });
    const store = createPhotoStore(deps);
    return { store, deps, network: deps.network };
  });
  return { devices };
}

describe("#95 swarm joins must not leak", () => {
  let testnet: Awaited<ReturnType<typeof createTestnet>>;
  beforeAll(async () => {
    testnet = await createTestnet(3);
  });
  afterAll(async () => {
    await testnet.destroy();
  });

  it("joins each topic once and releases every join on close", async () => {
    const { devices } = buildDevices(
      ["Creator1", "Creator2", "Creator3", "Reader"],
      testnet.bootstrap,
    );
    const [c1, c2, c3, reader] = devices;
    await c1.store.ready();
    await c2.store.ready();
    await c3.store.ready();
    await reader.store.ready();

    // ownDrive is joined once at setup; a fresh install has no albums.
    expect(activeJoins(reader.network)).toBe(1);

    const f1 = (await c1.store.createFolder("F1"))[1]!.folder;
    const f2 = (await c2.store.createFolder("F2"))[1]!.folder;
    const f3 = (await c3.store.createFolder("F3"))[1]!.folder;

    // Albums are encrypted, so the Reader joins through an ask the Admin
    // accepts; the share key alone no longer opens them. Each accepted ask
    // adds four joins (the ask drive, the album drive, this device's drive in
    // it and the album keyring), and close() leaves them all.
    await joinThroughAsk(c1.store, f1.id, reader.store, f1.shareKey);
    expect(activeJoins(reader.network)).toBe(5);

    await joinThroughAsk(c2.store, f2.id, reader.store, f2.shareKey);
    expect(activeJoins(reader.network)).toBe(9);

    await joinThroughAsk(c3.store, f3.id, reader.store, f3.shareKey);
    expect(activeJoins(reader.network)).toBe(13);

    // Re-joining an already-held folder (#47) re-files the request but must
    // not add a join: the topic already serves.
    const r1again = await reader.store.join(f1.shareKey);
    expect(r1again[0]).toBeNull();
    expect(activeJoins(reader.network)).toBe(13);

    // close() must release every join, including the identity join.
    await reader.store.close();
    expect(activeJoins(reader.network)).toBe(0);

    await c1.store.close();
    await c2.store.close();
    await c3.store.close();
  });
});
