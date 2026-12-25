import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import createTestnet from "hyperdht/testnet";
import { afterEach, expect, it, vi } from "vite-plus/test";
import { createHyperDriveStore, type HyperDriveStore } from "../src/adapters/hyper-drive-store.ts";
import { createHyperPeerNetwork } from "../src/adapters/hyper-peer-network.ts";
import { openPicture } from "../src/adapters/peer-picture.ts";
import type { IdentityProof } from "../src/ports/drive-store.ts";
import type { PeerEvent } from "../src/ports/peer-network.ts";

const cleanups: Array<() => Promise<void> | void> = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

const TOPIC = "f".repeat(64);
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** Bytes that start with the JPEG magic FF D8 FF. */
function jpeg(fill: number): Uint8Array {
  return Uint8Array.from([0xff, 0xd8, 0xff, ...Array.from({ length: 40 }, () => fill)]);
}

type Network = ReturnType<typeof createHyperPeerNetwork>;
type Identity = NonNullable<Parameters<typeof createHyperPeerNetwork>[0]["identity"]>;

type Phone = {
  net: Network;
  drives: HyperDriveStore;
  events: PeerEvent[];
  /** When each connection was proven, by connection id. */
  provenAt: Map<number, number>;
};

async function testnet(): Promise<{ bootstrap: string[] }> {
  const net = await createTestnet(3);
  cleanups.push(() => net.destroy());
  return { bootstrap: net.bootstrap as unknown as string[] };
}

/** A phone on the test network. It sends `picture` on every connection once that connection is proven. */
async function phone(
  bootstrap: string[],
  options: {
    picture?: Uint8Array;
    identity?: (drives: HyperDriveStore) => Identity;
    openPicture?: typeof openPicture;
  } = {},
): Promise<Phone> {
  const dir = mkdtempSync(join(tmpdir(), "justus-picture-net-"));
  const drives = createHyperDriveStore(dir);
  cleanups.push(async () => {
    await drives.close();
    rmSync(dir, { recursive: true, force: true });
  });
  await drives.ready();
  const ownIdentity = (await drives.openOwn()).key;
  const net = createHyperPeerNetwork({
    bootstrap,
    replicate: (conn, mayOffer) => drives.replicate(conn, mayOffer),
    identity: options.identity?.(drives) ?? drives,
    openPicture: options.openPicture,
    log: () => {},
  });
  cleanups.push(() => net.close());
  const result: Phone = { net, drives, events: [], provenAt: new Map() };
  net.start(ownIdentity, (event: PeerEvent) => {
    result.events.push(event);
    if (event.type !== "proven") return;
    result.provenAt.set(event.conn, Date.now());
    if (options.picture) net.sendPicture(event.conn, options.picture);
  });
  net.join(TOPIC, { server: true });
  net.findPeers(TOPIC, () => net.connectionCount() > 0);
  return result;
}

async function connectPhones(left: Phone, stayed: Phone): Promise<void> {
  await vi.waitFor(
    () => {
      expect(left.net.connectionCount()).toBeGreaterThan(0);
      expect(stayed.net.connectionCount()).toBeGreaterThan(0);
    },
    { timeout: 20_000, interval: 50 },
  );
}

function connOf(p: Phone): number {
  const event = p.events.find((e) => e.type === "connected");
  if (event?.type !== "connected") throw new Error("no connection");
  return event.conn;
}

function pictures(p: Phone): Uint8Array[] {
  return p.events.flatMap((e) => (e.type === "picture" && e.picture ? [e.picture] : []));
}

const same = (a: Uint8Array | undefined, b: Uint8Array) =>
  a !== undefined && Buffer.from(a).equals(Buffer.from(b));

it("hands each picture on once its sender is proven, even when the two proofs finish far apart", async () => {
  const { bootstrap } = await testnet();
  // Left's proof takes 800 ms to sign, so stayed is proven much later than left.
  const left = await phone(bootstrap, {
    picture: jpeg(1),
    identity: (drives) => ({
      signAsIdentity: async (message: Uint8Array) => {
        await sleep(800);
        return drives.signAsIdentity(message);
      },
      verifyIdentity: (proof: IdentityProof) => drives.verifyIdentity(proof),
      holdAsks: (conn) => drives.holdAsks(conn),
    }),
  });
  const stayed = await phone(bootstrap, { picture: jpeg(2) });
  await connectPhones(left, stayed);

  await vi.waitFor(
    () => {
      expect(pictures(left)).toHaveLength(1);
      expect(pictures(stayed)).toHaveLength(1);
    },
    { timeout: 15_000, interval: 50 },
  );
  expect(same(pictures(left)[0], jpeg(2))).toBe(true);
  expect(same(pictures(stayed)[0], jpeg(1))).toBe(true);

  const leftProven = left.provenAt.get(connOf(left)) ?? 0;
  const stayedProven = stayed.provenAt.get(connOf(stayed)) ?? 0;
  expect(stayedProven - leftProven).toBeGreaterThan(400);
}, 60_000);

it("a peer whose proof is refused never has its picture handed on, and gets none back", async () => {
  const { bootstrap } = await testnet();
  const left = await phone(bootstrap, { picture: jpeg(1) });
  // Stayed refuses left's proof with a plain false, so left is never proven on stayed's side.
  const stayed = await phone(bootstrap, {
    identity: (drives) => ({
      signAsIdentity: (message: Uint8Array) => drives.signAsIdentity(message),
      verifyIdentity: () => false,
      holdAsks: (conn) => drives.holdAsks(conn),
    }),
  });
  // Stayed closes the connection on the refusal, so the two ends never show one at once: wait for left's proof and for stayed to disconnect.
  await vi.waitFor(() => expect(left.provenAt.size).toBe(1), { timeout: 15_000, interval: 50 });
  await vi.waitFor(() => expect(stayed.events.some((e) => e.type === "connected")).toBe(true), {
    timeout: 15_000,
    interval: 50,
  });
  await vi.waitFor(() => expect(stayed.net.connectionCount()).toBe(0), {
    timeout: 15_000,
    interval: 50,
  });

  expect(stayed.net.sendPicture(connOf(stayed), jpeg(2))).toBe(false);
  await sleep(1_000);

  expect(pictures(stayed)).toEqual([]);
  expect(pictures(left)).toEqual([]);
}, 60_000);

it("a peer whose proof never comes back never has its picture handed on, and gets none back", async () => {
  const { bootstrap } = await testnet();
  // Left never signs, so stayed never receives a proof from it and never proves it.
  const left = await phone(bootstrap, {
    picture: jpeg(1),
    identity: (drives) => ({
      signAsIdentity: () => new Promise<never>(() => {}),
      verifyIdentity: (proof: IdentityProof) => drives.verifyIdentity(proof),
      holdAsks: (conn) => drives.holdAsks(conn),
    }),
  });
  const stayed = await phone(bootstrap);
  await connectPhones(left, stayed);
  await vi.waitFor(() => expect(left.provenAt.size).toBe(1), { timeout: 15_000, interval: 50 });

  expect(stayed.net.sendPicture(connOf(stayed), jpeg(2))).toBe(false);
  await sleep(1_000);

  expect(pictures(stayed)).toEqual([]);
  expect(pictures(left)).toEqual([]);
}, 60_000);

it("sendPicture on a closed connection returns false", async () => {
  const { bootstrap } = await testnet();
  const left = await phone(bootstrap);
  const stayed = await phone(bootstrap);
  await connectPhones(left, stayed);
  const conn = connOf(stayed);
  await vi.waitFor(() => expect(stayed.provenAt.has(conn)).toBe(true), {
    timeout: 15_000,
    interval: 50,
  });
  expect(stayed.net.sendPicture(conn, jpeg(2))).toBe(true);

  stayed.net.drop(conn);
  await vi.waitFor(
    () =>
      expect(stayed.events.some((e) => e.type === "disconnected" && e.conn === conn)).toBe(true),
    { timeout: 10_000, interval: 50 },
  );
  expect(stayed.net.sendPicture(conn, jpeg(2))).toBe(false);
}, 60_000);

it("a drive still replicates over a connection whose peer has no picture channel", async () => {
  const { bootstrap } = await testnet();
  // Left is a phone without the picture channel: opening it throws, as a release without it would.
  const left = await phone(bootstrap, {
    openPicture: () => {
      throw new Error("no picture channel");
    },
  });
  // Stayed has the channel and tries to open and send on it.
  const stayed = await phone(bootstrap, { picture: jpeg(2) });
  await connectPhones(left, stayed);

  const album = await stayed.drives.openOwn("album");
  await album.put("/file", Buffer.from("hello"));

  const [error, drive] = await left.drives.open(album.key, { timeoutMs: 5_000 });
  expect(error).toBeNull();
  if (!drive) throw new Error("drive not opened");
  await vi.waitFor(
    async () => {
      await drive.update();
      expect(Buffer.from(await drive.readBytes("/file")).toString()).toBe("hello");
    },
    { timeout: 15_000, interval: 200 },
  );
  expect(pictures(left)).toEqual([]);
}, 60_000);
