import { afterEach, expect, it, vi } from "vite-plus/test";
import createTestnet from "hyperdht/testnet";
import { createHyperPeerNetwork } from "../src/adapters/hyper-peer-network.ts";

const cleanups: Array<() => Promise<void> | void> = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

/** Two phones in one album, connected. */
async function twoPhones() {
  const net = await createTestnet(3);
  cleanups.push(() => net.destroy());
  const phone = () => {
    const network = createHyperPeerNetwork({
      bootstrap: net.bootstrap as unknown as string[],
      replicate: () => {},
      log: () => {},
    });
    cleanups.push(() => network.close());
    network.start("a".repeat(64), () => {});
    network.join("f".repeat(64), { server: true });
    network.findPeers("f".repeat(64), () => network.connectionCount() > 0);
    return network;
  };
  const phones = { left: phone(), stayed: phone() };
  await connected(phones.left, phones.stayed);
  return phones;
}

type Network = ReturnType<typeof createHyperPeerNetwork>;

const connected = (left: Network, stayed: Network) =>
  vi.waitFor(
    () => {
      expect(left.connectionCount()).toBeGreaterThan(0);
      expect(stayed.connectionCount()).toBeGreaterThan(0);
    },
    { timeout: 20_000, interval: 50 },
  );

interface TwoPhones {
  left: Network;
  stayed: Network;
}

/** Both phones may dial at once. Hyperswarm does not know the second dial yet, so a pause at that moment
 * gives it no goodbye and it ends by itself after 13 s (#1825). One connection for a second: the dials are over. */
async function dialsOver(phones: TwoPhones) {
  const { left, stayed } = phones;
  let since = performance.now();
  await vi.waitFor(
    () => {
      if (left.connectionCount() !== 1 || stayed.connectionCount() !== 1) since = performance.now();
      expect(performance.now() - since).toBeGreaterThan(1_000);
    },
    { timeout: 20_000, interval: 20 },
  );
}

it("a phone that is left says goodbye, and finds its peers again on return", async () => {
  const { left, stayed } = await twoPhones();
  await dialsOver({ left, stayed });
  await left.pause();
  expect(left.connectionCount()).toBe(0);
  await vi.waitFor(() => expect(stayed.connectionCount()).toBe(0), { timeout: 5_000 });
  await left.resume();
  await connected(left, stayed);
}, 60_000);

it("a return before the goodbye is done still finds the peers again", async () => {
  const { left, stayed } = await twoPhones();
  void left.pause();
  void left.resume();
  void left.pause();
  await left.resume();
  await connected(left, stayed);
}, 60_000);

it("a phone closed while it is away stays closed", async () => {
  const { left } = await twoPhones();
  await left.pause();
  await left.close();
  await left.resume();
  expect(left.connectionCount()).toBe(0);
}, 60_000);
