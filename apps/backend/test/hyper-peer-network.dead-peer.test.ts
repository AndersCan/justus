import { afterEach, expect, it, vi } from "vite-plus/test";
import createTestnet from "hyperdht/testnet";
import { createHyperPeerNetwork } from "../src/adapters/hyper-peer-network.ts";

const cleanups: Array<() => Promise<void> | void> = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

/** The part of a secret stream the test needs: its raw socket, whose writes it can stop. */
interface SilenceableConn {
  rawStream?: { write: () => boolean };
}

interface CreatePhoneOptions {
  bootstrap: NonNullable<Parameters<typeof createHyperPeerNetwork>[0]["bootstrap"]>;
  replicate: (conn: SilenceableConn) => void;
}

function createPhone(options: CreatePhoneOptions): ReturnType<typeof createHyperPeerNetwork> {
  const network = createHyperPeerNetwork({ ...options, log: () => {} });
  cleanups.push(() => network.close());
  network.start("a".repeat(64), () => {});
  network.join("f".repeat(64), { server: true });
  network.findPeers("f".repeat(64), () => network.connectionCount() > 0);
  return network;
}

it("a silent peer is dropped within 15 s, without a goodbye", async () => {
  const net = await createTestnet(3);
  cleanups.push(() => net.destroy());
  const leftConns: SilenceableConn[] = [];
  const left = createPhone({ bootstrap: net.bootstrap, replicate: (conn) => leftConns.push(conn) });
  const stayed = createPhone({ bootstrap: net.bootstrap, replicate: () => {} });
  await vi.waitFor(
    () => {
      expect(left.connectionCount()).toBeGreaterThan(0);
      expect(stayed.connectionCount()).toBeGreaterThan(0);
    },
    { timeout: 20_000, interval: 50 },
  );

  /* Both phones may dial at once; a second connection is not replicated and would stay open.
   * Wait until each phone has exactly one connection for a second. */
  let since = performance.now();
  await vi.waitFor(
    () => {
      if (left.connectionCount() !== 1 || stayed.connectionCount() !== 1) since = performance.now();
      expect(performance.now() - since).toBeGreaterThan(1_000);
    },
    { timeout: 20_000, interval: 20 },
  );

  /** The left phone's bytes stop leaving and nothing is said: it has dropped off the network. */
  for (const conn of leftConns) {
    if (conn.rawStream) conn.rawStream.write = () => true;
  }
  const cutAt = performance.now();
  await vi.waitFor(() => expect(stayed.connectionCount()).toBe(0), {
    timeout: 15_000,
    interval: 100,
  });
  expect(performance.now() - cutAt).toBeLessThan(15_000);
}, 60_000);
