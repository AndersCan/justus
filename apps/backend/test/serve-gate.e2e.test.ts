import c from "compact-encoding";
import { randomBytes } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import createTestnet from "hyperdht/testnet";
import Hypercore from "hypercore";
import crypto from "hypercore-crypto";
import Protomux from "protomux";
import { afterEach, describe, expect, test } from "vite-plus/test";
import { createHyperDriveStore, type HyperDriveStore } from "../src/adapters/hyper-drive-store.ts";
import { createHyperPeerNetwork } from "../src/adapters/hyper-peer-network.ts";
import { greetPeer } from "../src/adapters/peer-identity.ts";
import { PROOF_PROTOCOL, proofMessage, provePeer } from "../src/adapters/peer-proof.ts";
import type { Drive, IdentityProof } from "../src/ports/drive-store.ts";
import type { MayServe, PeerEvent } from "../src/ports/peer-network.ts";
import { eventually } from "./p2p-scenarios.ts";

const cleanups: Array<() => unknown> = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

async function phone(): Promise<HyperDriveStore> {
  const dir = mkdtempSync(join(tmpdir(), "justus-serve-"));
  const drives = createHyperDriveStore(dir);
  cleanups.push(async () => {
    await drives.close();
    rmSync(dir, { recursive: true, force: true });
  });
  await drives.ready();
  return drives;
}

/** The two ends of one real Noise connection, open. */
async function connection(): Promise<[any, any]> {
  const [a, b] = [true, false].map((first) => Hypercore.createProtocolStream(first) as any);
  a.pipe(b).pipe(a);
  const ends = [a.noiseStream, b.noiseStream] as [any, any];
  for (const end of ends) {
    end.on("error", () => {});
    cleanups.push(() => end.destroy());
  }
  await Promise.all(ends.map((end) => end.opened));
  return ends;
}

async function albumWith(drives: HyperDriveStore, name: string, bytes = Buffer.from(name)) {
  const drive = await drives.openOwn(name);
  await drive.put("/file", bytes);
  return drive;
}

/** What the phone reads of `/file` in someone else's drive within `ms`. */
async function read(drives: HyperDriveStore, options: { of: Drive; ms: number }) {
  const { of, ms } = options;
  const [error, drive] = await drives.open(of.key, { timeoutMs: 5_000 });
  if (error) throw error;
  const deadline = Date.now() + ms;
  while (Date.now() < deadline) {
    await Promise.race([drive.update(), new Promise((r) => setTimeout(r, 100))]);
    const bytes = await Promise.race([
      drive.readBytes("/file").catch(() => undefined),
      new Promise<undefined>((r) => setTimeout(() => r(undefined), 500)),
    ]);
    if (bytes) return Buffer.from(bytes).toString();
    await new Promise((r) => setTimeout(r, 50));
  }
  return undefined;
}

describe("a refused core on one connection", () => {
  test("gives nothing while another core arrives, and the connection stays open", async () => {
    const [ada, ben] = [await phone(), await phone()];
    const [secret, shared] = [await albumWith(ada, "secret"), await albumWith(ada, "shared")];
    const [toBen, toAda] = await connection();
    const refused = ada.discoveryKeyOf(secret.key);
    ada.replicate(toBen, (discoveryKey: string) => discoveryKey !== refused);
    ben.replicate(toAda);
    expect(await read(ben, { of: shared, ms: 5_000 })).toBe("shared");
    expect(await read(ben, { of: secret, ms: 2_000 })).toBeUndefined();
    expect([toBen.destroyed, toAda.destroyed]).toEqual([false, false]);
    expect(await read(ben, { of: await albumWith(ada, "later"), ms: 5_000 })).toBe("later");
  }, 30_000);

  test("stops us from fetching that core from the peer too: a core's channel goes both ways", async () => {
    const [ada, ben] = [await phone(), await phone()];
    const [bens, other] = [await albumWith(ben, "bens"), await albumWith(ben, "other")];
    const [toBen, toAda] = await connection();
    const refused = ada.discoveryKeyOf(bens.key);
    ada.replicate(toBen, (discoveryKey: string) => discoveryKey !== refused);
    ben.replicate(toAda);
    expect(await read(ada, { of: other, ms: 5_000 })).toBe("other");
    expect(await read(ada, { of: bens, ms: 2_000 })).toBeUndefined();
  }, 30_000);

  test("is also what a rule that throws leads to, and nothing is left uncaught", async () => {
    const [ada, ben] = [await phone(), await phone()];
    const drive = await albumWith(ada, "album");
    const [toBen, toAda] = await connection();
    ada.replicate(toBen, () => {
      throw new Error("lists not read");
    });
    ben.replicate(toAda);
    // Vitest fails the run on an unhandled rejection.
    expect(await read(ben, { of: drive, ms: 1_000 })).toBeUndefined();
    expect(toBen.destroyed).toBe(false);
  }, 30_000);
});

describe("asks held until the proof", () => {
  /** Asks for `count` random cores. */
  async function flood(theirs: any, count: number): Promise<void> {
    const mux = Protomux.from(theirs);
    for (let i = 0; i < count && !theirs.destroyed; i++) {
      mux.createChannel({ protocol: "hypercore/alpha", id: randomBytes(32) }).open();
      if (i % 500 === 0) await new Promise((r) => setTimeout(r, 0));
    }
    await new Promise((r) => setTimeout(r, 500));
  }

  test("are kept for a person in very many albums", async () => {
    const [ours, theirs] = await connection();
    (await phone()).holdAsks(ours);
    await flood(theirs, 5_000);
    expect(ours.destroyed).toBe(false);
  }, 60_000);

  test("close the connection when there are more than an honest phone sends", async () => {
    const [ours, theirs] = await connection();
    (await phone()).holdAsks(ours);
    await flood(theirs, 12_000);
    expect(ours.destroyed).toBe(true);
  }, 60_000);
});

describe("the proof of an identity", () => {
  const signer = () => {
    const pair = crypto.keyPair();
    return {
      identity: Buffer.from(Hypercore.key(pair.publicKey)).toString("hex"),
      pair,
    };
  };
  const proofBy = (who: ReturnType<typeof signer>, message: Uint8Array) =>
    Buffer.concat([
      Buffer.from(who.identity, "hex"),
      who.pair.publicKey,
      crypto.sign(Buffer.from(message), who.pair.secretKey),
    ]);

  /** What a phone makes of these raw proof bytes: `make` gets the peer's end and the phone's end. */
  async function judge(make: (theirs: any, ours: any) => Uint8Array) {
    const drives = await phone();
    const [ours, theirs] = await connection();
    const settled: Array<string | undefined> = [];
    provePeer(ours, {
      ownIdentity: (await drives.openOwn()).key,
      sign: (message) => drives.signAsIdentity(message),
      verify: (proof) => drives.verifyIdentity(proof),
      onSettled: (identity) => settled.push(identity),
    });
    const channel = Protomux.from(theirs).createChannel({ protocol: PROOF_PROTOCOL });
    const message = channel.addMessage({ encoding: c.buffer });
    channel.open();
    message.send(make(theirs, ours));
    await eventually(
      async () => settled.length > 0 || ours.destroyed,
      Boolean,
      "the phone's answer to the proof",
      5_000,
    );
    return { settled, closed: ours.destroyed };
  }

  const ada = signer();

  test("holds when signed on this connection by the identity's key", async () => {
    const result = await judge((theirs) => proofBy(ada, proofMessage(theirs, "us")));
    expect(result).toEqual({ settled: [ada.identity], closed: false });
  });

  test("closes the connection when another key signed it", async () => {
    const mallory = signer();
    const result = await judge((theirs) => {
      const own = proofBy(mallory, proofMessage(theirs, "us"));
      return Buffer.concat([Buffer.from(ada.identity, "hex"), own.subarray(32)]);
    });
    expect(result).toEqual({ settled: [], closed: true });
  });

  test("closes the connection when it was signed on another one", async () => {
    const [elsewhere] = await connection();
    const result = await judge(() => proofBy(ada, proofMessage(elsewhere, "us")));
    expect(result).toEqual({ settled: [], closed: true });
  });

  test("closes the connection when it is our own side's proof sent back", async () => {
    const result = await judge((_theirs, ours) => proofBy(ada, proofMessage(ours, "us")));
    expect(result).toEqual({ settled: [], closed: true });
  });

  test("is undefined for a peer that does not know the proof", async () => {
    const drives = await phone();
    const [ours, theirs] = await connection();
    Protomux.from(theirs);
    const settled: Array<string | undefined> = [];
    provePeer(ours, {
      ownIdentity: (await drives.openOwn()).key,
      sign: (message) => drives.signAsIdentity(message),
      verify: (proof) => drives.verifyIdentity(proof),
      onSettled: (identity) => settled.push(identity),
    });
    await eventually(
      async () => settled.length,
      (n) => n === 1,
      "settled",
      5_000,
    );
    expect([settled, ours.destroyed]).toEqual([[undefined], false]);
  });

  test("closes the connection to a peer that opens the proof and sends nothing", async () => {
    const drives = await phone();
    const [ours, theirs] = await connection();
    const outcomes: string[] = [];
    provePeer(ours, {
      ownIdentity: (await drives.openOwn()).key,
      sign: (message) => drives.signAsIdentity(message),
      verify: (proof) => drives.verifyIdentity(proof),
      onSettled: () => outcomes.push("settled"),
      onSilent: () => outcomes.push("silent"),
      timeoutMs: 300,
    });
    const channel = Protomux.from(theirs).createChannel({ protocol: PROOF_PROTOCOL });
    channel.addMessage({ encoding: c.buffer });
    channel.open();
    await eventually(async () => outcomes.length, Boolean, "an outcome", 5_000);
    expect([outcomes, ours.destroyed]).toEqual([["silent"], true]);
  });

  test("closes the connection when our own signature fails, so the next one tries again", async () => {
    const drives = await phone();
    const [ours] = await connection();
    const errors: string[] = [];
    provePeer(ours, {
      ownIdentity: (await drives.openOwn()).key,
      sign: async () => [new Error("no key"), null],
      verify: (proof) => drives.verifyIdentity(proof),
      onSettled: () => {},
      onSignError: (error) => errors.push(error.message),
    });
    await eventually(async () => errors.length, Boolean, "the error", 5_000);
    expect([errors, ours.destroyed]).toEqual([["no key"], true]);
  });
});

describe("a serving rule on the swarm", () => {
  type Options = {
    rule?: MayServe;
    signDelayMs?: number;
    proves?: boolean;
    /** The identity this phone greets with, when it is not its own. */
    claims?: string;
  };

  async function mesh() {
    const testnet = await createTestnet(3);
    cleanups.push(() => testnet.destroy());
    const topic = crypto.randomBytes(32).toString("hex");
    return async (options: Options = {}) => {
      const drives = await phone();
      const identity = (await drives.openOwn()).key;
      const events: Array<{ at: number; type: string }> = [];
      const provenAfter: number[] = [];
      const network = createHyperPeerNetwork({
        bootstrap: testnet.bootstrap,
        replicate: (conn, mayOffer) => drives.replicate(conn, mayOffer),
        greetPeer: (...[conn, own, onIdentity]: Parameters<typeof greetPeer>) =>
          greetPeer(conn, options.claims ? Buffer.from(options.claims, "hex") : own, onIdentity),
        log: ((event: string, fields: { ms: number }) => {
          if (event === "identity.proven") provenAfter.push(fields.ms);
        }) as never,
        identity:
          options.proves === false
            ? undefined
            : {
                holdAsks: drives.holdAsks,
                verifyIdentity: (proof: IdentityProof) => drives.verifyIdentity(proof),
                async signAsIdentity(message: Uint8Array) {
                  await new Promise((r) => setTimeout(r, options.signDelayMs ?? 0));
                  return drives.signAsIdentity(message);
                },
              },
      });
      cleanups.push(() => network.close());
      network.start(
        identity,
        (e: PeerEvent) => events.push({ at: Date.now(), type: e.type }),
        7,
        options.rule,
      );
      return {
        drives,
        identity,
        network,
        events,
        provenAfter,
        join() {
          network.join(topic, { server: true });
          network.findPeers(topic, () => network.connectionCount() > 0);
        },
      };
    };
  }

  test("two phones that prove themselves late still sync, also a drive opened afterwards", async () => {
    const node = await mesh();
    const onlyProven: MayServe = ({ identity }) => identity !== undefined;
    const ada = await node({ rule: onlyProven, signDelayMs: 1_500 });
    const ben = await node({ rule: onlyProven, signDelayMs: 700 });
    const [adas, bens] = [await albumWith(ada.drives, "adas"), await albumWith(ben.drives, "bens")];
    ada.join();
    ben.join();
    expect(await read(ben.drives, { of: adas, ms: 15_000 })).toBe("adas");
    expect(await read(ada.drives, { of: bens, ms: 15_000 })).toBe("bens");
    expect(await read(ben.drives, { of: await albumWith(ada.drives, "new"), ms: 5_000 })).toBe(
      "new",
    );
  }, 60_000);

  test("a peer without a proof is asked about as unknown, before and after the drive opens", async () => {
    const node = await mesh();
    const ada = await node({ rule: ({ identity }) => identity !== undefined });
    const ben = await node({ proves: false });
    const before = await albumWith(ada.drives, "before");
    ada.join();
    ben.join();
    await eventually(
      async () => ben.network.connectionCount(),
      (n) => n > 0,
      "connected",
      15_000,
    );
    expect(await read(ben.drives, { of: before, ms: 2_000 })).toBeUndefined();
    const after = await albumWith(ada.drives, "after");
    expect(await read(ben.drives, { of: after, ms: 2_000 })).toBeUndefined();
    expect(ben.network.connectionCount()).toBeGreaterThan(0);
  }, 60_000);

  test("a peer that says one identity and proves another is cut off", async () => {
    const node = await mesh();
    const ada = await node({ rule: () => false });
    const mallory = await node({ claims: (await node()).identity });
    ada.join();
    mallory.join();
    await eventually(
      async () => ada.events.some((e) => e.type === "disconnected"),
      Boolean,
      "cut off",
      15_000,
    );
    // It was the proof that Ada judged, not a peer that went away.
    expect(ada.provenAfter.length).toBeGreaterThan(0);
  }, 60_000);

  test("a drive that is stored but closed reaches a peer that asked before the proof", async () => {
    const node = await mesh();
    const ada = await node({ rule: () => true });
    const ben = await node({ proves: false });
    const closed = await albumWith(ada.drives, "closed");
    await ada.drives.release(closed);
    const reading = read(ben.drives, { of: closed, ms: 15_000 });
    // Corestore closes a released core after 8 s without use, and does not say when.
    await new Promise((r) => setTimeout(r, 9_000));
    ada.join();
    ben.join();
    expect(await reading).toBe("closed");
  }, 60_000);

  test("a changed rule closes that person's connection, and the other album's file still arrives whole", async () => {
    const node = await mesh();
    const blocked = new Set<string>();
    const ada = await node({ rule: ({ discoveryKey }) => !blocked.has(discoveryKey) });
    const ben = await node();
    const bytes = Buffer.alloc(24 * 1024 * 1024, "v");
    const [left, kept] = [
      await albumWith(ada.drives, "left"),
      await albumWith(ada.drives, "kept", bytes),
    ];
    ada.join();
    ben.join();
    expect(await read(ben.drives, { of: left, ms: 15_000 })).toBe("left");
    const [, drive] = await ben.drives.open(kept.key, { timeoutMs: 5_000 });
    await eventually(
      () => drive!.bytesHere("/file").then(() => drive!.fetchIndex({ timeoutMs: 5_000 })),
      (index) => index === "fetched",
      "the file list",
      10_000,
    );
    const video = drive!.readBytes("/file");
    while ((await drive!.bytesHere("/file")) === 0) await new Promise((r) => setTimeout(r, 1));

    const openBefore = ada.network.connectionCount();
    ada.network.servingChanged("00".repeat(32));
    expect(ada.network.connectionCount()).toBe(openBefore);
    blocked.add(ada.drives.discoveryKeyOf(left.key));
    expect(await drive!.bytesHere("/file")).toBeLessThan(bytes.byteLength);
    const changedAt = Date.now();
    ada.network.servingChanged(ben.identity);
    const reopened = () => ada.events.find((e) => e.type === "connected" && e.at >= changedAt);
    await eventually(async () => reopened(), Boolean, "connected again", 30_000);
    const reopenMs = reopened()!.at - changedAt;
    expect(reopenMs).toBeLessThan(10_000);

    expect((await video)?.byteLength).toBe(bytes.byteLength);
    await left.put("/file", Buffer.from("newer"));
    await new Promise((r) => setTimeout(r, 1_500));
    expect(await read(ben.drives, { of: left, ms: 1_000 })).toBe("left");
  }, 90_000);
});
