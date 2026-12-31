import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import Corestore from "corestore";
import createTestnet from "hyperdht/testnet";
import { expect, it, vi } from "vite-plus/test";
import { createSlowLink } from "../slow-link/slow-link.ts";
import { createHyperPeerNetwork } from "./hyper-peer-network.ts";

const TOPIC = "f".repeat(64);
const BLOCK_BYTES = 16 * 1024;
const BLOCKS = 16; // 256 KiB
const KBIT_PER_SECOND = 1024;
/** Sending the file at this rate takes this long on the slow link. */
const EXPECTED_MS = (BLOCKS * BLOCK_BYTES * 8) / KBIT_PER_SECOND; // 2048 ms

interface StartPhoneOptions {
  bootstrap: string[];
  pace?: ReturnType<typeof createSlowLink>;
}

function startPhone(store: InstanceType<typeof Corestore>, options: StartPhoneOptions) {
  const network = createHyperPeerNetwork({
    bootstrap: options.bootstrap,
    replicate: (conn) => store.replicate(conn),
    pace: options.pace,
    log: () => {},
  });
  network.start("a".repeat(64), () => {});
  network.join(TOPIC, { server: true });
  network.findPeers(TOPIC, () => network.connectionCount() > 0);
  return network;
}

it("a file of known size crosses a slow link in about size / rate", async () => {
  const net = await createTestnet(3);
  const dir = await mkdtemp(join(tmpdir(), "slow-link-"));
  const sender = new Corestore(join(dir, "sender"));
  const receiver = new Corestore(join(dir, "receiver"));
  try {
    const file = sender.get({ name: "file" });
    await file.ready();
    await file.append(Array.from({ length: BLOCKS }, (_, i) => Buffer.alloc(BLOCK_BYTES, i)));

    // Only the sending phone is on the slow link: its bytes in both directions are paced.
    const senderPhone = startPhone(sender, {
      bootstrap: net.bootstrap,
      pace: createSlowLink({ kbitPerSecond: KBIT_PER_SECOND }),
    });
    const receiverPhone = startPhone(receiver, { bootstrap: net.bootstrap });

    const copy = receiver.get({ key: file.key });
    await copy.ready();
    await vi.waitFor(() => expect(copy.peers.length).toBeGreaterThan(0), {
      timeout: 20_000,
      interval: 50,
    });

    const started = performance.now();
    await Promise.all(Array.from({ length: BLOCKS }, (_, i) => copy.get(i)));
    const elapsed = performance.now() - started;

    expect(elapsed).toBeGreaterThan(EXPECTED_MS * 0.75);
    expect(elapsed).toBeLessThan(EXPECTED_MS * 2.5);
    await Promise.all([senderPhone.close(), receiverPhone.close()]);
  } finally {
    await sender.close();
    await receiver.close();
    await net.destroy();
    await rm(dir, { recursive: true, force: true });
  }
}, 30_000);
