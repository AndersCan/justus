import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import Corestore from "corestore";
import createTestnet from "hyperdht/testnet";
import { afterEach, expect, it, vi } from "vite-plus/test";
import { createSlowLink } from "../slow-link/slow-link.ts";
import { createHyperPeerNetwork } from "./hyper-peer-network.ts";

const cleanups: Array<() => Promise<void> | void> = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

const TOPIC = "f".repeat(64);
const BLOCK_BYTES = 16 * 1024;
const BLOCKS = 16; // 256 KiB
const KBIT_PER_SECOND = 1024;

/** Sending a file of `BLOCKS * BLOCK_BYTES` bytes at this rate takes this long on the slow link. */
const EXPECTED_MS = (BLOCKS * BLOCK_BYTES * 8) / KBIT_PER_SECOND; // 2048 ms

interface PhoneOptions {
  bootstrap: string[];
  store: InstanceType<typeof Corestore>;
  pace?: ReturnType<typeof createSlowLink>;
}

function createPhone(options: PhoneOptions) {
  const network = createHyperPeerNetwork({
    bootstrap: options.bootstrap,
    replicate: (conn) => options.store.replicate(conn),
    pace: options.pace,
    log: () => {},
  });
  cleanups.push(() => network.close());
  network.start("a".repeat(64), () => {});
  network.join(TOPIC, { server: true });
  network.findPeers(TOPIC, () => network.connectionCount() > 0);
  return network;
}

it("a file of known size crosses a slow link in about size / rate", async () => {
  const net = await createTestnet(3);
  cleanups.push(() => net.destroy());
  const dir = await mkdtemp(join(tmpdir(), "slow-link-"));
  cleanups.push(() => rm(dir, { recursive: true, force: true }));

  const sender = new Corestore(join(dir, "sender"));
  const receiver = new Corestore(join(dir, "receiver"));
  cleanups.push(async () => {
    await sender.close();
    await receiver.close();
  });

  const file = sender.get({ name: "file" });
  await file.ready();
  await file.append(Array.from({ length: BLOCKS }, (_, i) => Buffer.alloc(BLOCK_BYTES, i)));

  // Only the sending phone is on the slow link: its bytes in both directions are paced.
  createPhone({
    bootstrap: net.bootstrap,
    store: sender,
    pace: createSlowLink({ kbitPerSecond: KBIT_PER_SECOND }),
  });
  createPhone({ bootstrap: net.bootstrap, store: receiver });

  const copy = receiver.get({ key: file.key });
  await copy.ready();
  await vi.waitFor(() => expect(copy.peers.length).toBeGreaterThan(0), {
    timeout: 20_000,
    interval: 50,
  });

  const started = performance.now();
  for (let i = 0; i < BLOCKS; i++) {
    await copy.get(i);
  }
  const elapsed = performance.now() - started;

  expect(elapsed).toBeGreaterThan(EXPECTED_MS * 0.75);
  expect(elapsed).toBeLessThan(EXPECTED_MS * 2.5);
}, 30_000);
