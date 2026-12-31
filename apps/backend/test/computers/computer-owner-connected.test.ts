/** When a person's computer says that their phone is connected, on fake devices. */
import { expect, it } from "vite-plus/test";
import type { PeerEvent } from "../../src/ports/peer-network.ts";
import { albumOnMac, start, stop } from "../fakes/fake-devices.ts";
import { restarted } from "../fakes/fake-store-deps.ts";
import { setFakeNodeConnected } from "../fakes/fake-world.ts";

const CONN = -1;

it("a phone counts as connected once it signed for the connection, before its drive proves who it is", async () => {
  const { hub, ben, mac } = await albumOnMac();
  const phone = (await mac.store.computers()).read().owner?.identity ?? "";
  await stop(ben);
  setFakeNodeConnected({ hub, node: ben.deps.node, connected: false });
  await stop(mac);

  const deps = restarted(mac.deps);
  const { network } = deps;
  let emit: (event: PeerEvent) => void = () => {};
  const heard = {
    ...network,
    start: (...args: Parameters<typeof network.start>) => {
      [, emit] = args;
      network.start(...args);
    },
  };
  const again = await start({ ...deps, network: heard });
  const isConnected = async () => (await again.store.savedAlbums()).isPersonConnected;
  expect(await isConnected()).toBe(false);

  emit({ type: "connected", conn: CONN, peerKey: "1".repeat(64), initiator: true });
  expect(await isConnected()).toBe(false);
  emit({ type: "proven", conn: CONN, identity: phone });
  expect(await isConnected()).toBe(true);
  emit({ type: "disconnected", conn: CONN, peerKey: "1".repeat(64) });
  expect(await isConnected()).toBe(false);
});
