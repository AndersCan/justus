/**
 * Node harness for real-swarm tests: real Corestore, Hyperdrive, Hyperswarm (on
 * a `hyperdht/testnet`), the real protomux identity greeting, real node fs.
 * Only the loopback server is a stand-in. Use it for any behaviour that depends
 * on how the p2p libraries actually behave (#200): a fake would encode our
 * assumptions instead of checking them. The Bare twin is `test/bare/net.ts`.
 */
import { freeBytesIn } from "../src/albums/move-space.ts";
import { createHyperPeerNetwork } from "../src/adapters/hyper-peer-network.ts";
import { createHyperDriveStore, type HyperDriveStore } from "../src/adapters/hyper-drive-store.ts";
import { createP2pLog, type P2pEvent } from "../src/p2p-log.ts";
import { createPhotoStore, type PhotoStoreDeps } from "../src/photo-store.ts";
import { createSlowLink } from "../src/slow-link/slow-link.ts";
import { createPictureStore } from "../src/profile-pictures/picture-store.ts";
import type { PeerEvent } from "../src/ports/peer-network.ts";
import type { DriveWorld } from "./contracts/drive-store.contract.ts";
import type { PeerNode, PeerWorld } from "./contracts/peer-network.contract.ts";
import type { WiredNode, WiredWorld } from "./contracts/wired.contract.ts";
import { fakeStoreDeps } from "./fakes/fake-store-deps.ts";
import { trackTmpPath } from "./tmp-dirs.ts";
import {
  albumKeyIn,
  albumKeysIn,
  eventually,
  type Line,
  recordAnswers,
  type Net,
  type Peer,
  type PhotoChanged,
} from "./p2p-scenarios.ts";
import type { Drive } from "../src/ports/drive-store.ts";
import createTestnet from "hyperdht/testnet";
import Hyperswarm from "hyperswarm";
import { randomBytes } from "node:crypto";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import * as nodeFs from "node:fs";
import { tmpdir } from "node:os";
import * as nodePath from "node:path";
import { dirname, join } from "node:path";

export { eventually, type Net } from "./p2p-scenarios.ts";

/**
 * The album key the phone saved for the folder that uses `driveKey` (newest first),
 * or undefined for a plain album. An older drive opens with the key its record names.
 * `driveKey`: any key the peer's saved record of that album names (its share key, its
 * own drive, an old share key).
 */
export function albumKeyOn(peer: { storageDir: string }, driveKey: string): Uint8Array | undefined {
  return albumKeyIn(nodeFs.readFileSync(join(peer.storageDir, "justus.json"), "utf8"), {
    driveKey,
  });
}

/** Options for `openWithHeldKey`. */
export interface OpenWithHeldKeyOptions {
  key: string;
  timeoutMs: number;
  /** Reads the saved record at a path; defaults to the file on disk. */
  readSaved?: (path: string) => string;
}

function unsafeReadSaved(path: string): string {
  return nodeFs.readFileSync(path, "utf8");
}

/**
 * Opens `key` with a key the phone already holds for it: `albumKeyOn` first, then each
 * album key the saved record lists for the folder, then no key. A drive that is already
 * open with the right key answers at once, so a wrong guess costs nothing. Returns the
 * drive, or the last error when every candidate fails.
 */
export async function openWithHeldKey(
  peer: Peer,
  options: OpenWithHeldKeyOptions,
): Promise<[Error, undefined] | [undefined, Drive]> {
  const { key, timeoutMs } = options;
  const saved = (options.readSaved ?? unsafeReadSaved)(join(peer.storageDir, "justus.json"));
  const candidates = [
    albumKeyOn(peer, key),
    ...albumKeysIn(saved, { driveKey: key }).map((hex) => new Uint8Array(Buffer.from(hex, "hex"))),
    undefined,
  ];
  let last: Error | undefined;
  for (const albumKey of candidates) {
    const [err, drive] = await peer.drives.open(key, { timeoutMs, albumKey });
    if (!err && drive) return [undefined, drive];
    last = err ? new Error(err.message) : last;
  }
  return [last ?? new Error(`drive ${key} did not open`), undefined];
}

/**
 * A phone from before the version channel has no refusal logic, so it never
 * drops a link on seeing a peer with no version. Without this the emulated
 * legacy phone hangs up on the current one before the current one has read its name.
 */
function legacyNetwork<N extends { drop(conn: number): void }>(network: N, legacy?: boolean): N {
  return legacy ? { ...network, drop: () => {} } : network;
}

/** From now on nothing arrives through `line`, and neither side is told: a phone that went out of reach. */
export function cutLine(line: Line): void {
  line.rawStream.write = () => true;
}

export async function realNet(): Promise<Net> {
  const testnet = await createTestnet(5);
  const dirs: string[] = [];
  const live = new Set<Peer>();
  const networks: Array<{ close(): Promise<void> }> = [];

  async function peer(
    name: string,
    storageDir?: string,
    opts: {
      peerProtocol?: number;
      legacy?: boolean;
      isProtocol6?: boolean;
      friends?: string[];
      offerReachMs?: number;
      enrolmentWaitMs?: number;
      videoFetchBytes?: number;
      isBlocked?: (identity: string) => boolean;
      server?: PhotoStoreDeps["server"];
      convert?: PhotoStoreDeps["convert"];
      fs?: PhotoStoreDeps["fs"];
      isUnmetered?: boolean;
      /** Every other peer passes for a computer, so that it can show a code whatever it has. */
      isPhone?: boolean;
      /** Lets bytes through this slowly, for what shows while they come. */
      kbitPerSecond?: number;
      /** Profile pictures on disk under the storage dir; sharing is off without it. */
      pictures?: boolean;
      /** Told each connection of this phone. */
      onLine?: (line: Line) => void;
    } = {},
  ): Promise<Peer> {
    const dir = storageDir ?? trackTmpPath(mkdtempSync(join(tmpdir(), `justus-real-${name}-`)));
    if (!storageDir) dirs.push(dir);
    const changes: PhotoChanged[] = [];
    const events: P2pEvent[] = [];
    const drives = createHyperDriveStore(join(dir, "corestore"), undefined, {
      freeBytes: () => freeBytesIn(nodeFs, dir),
    });
    const network = legacyNetwork(
      createHyperPeerNetwork({
        bootstrap: testnet.bootstrap,
        replicate(conn, mayOffer) {
          opts.onLine?.(conn as Line);
          return drives.replicate(conn, mayOffer);
        },
        identity: opts.isProtocol6 ? undefined : drives,
        log: createP2pLog((e: P2pEvent) => events.push(e)),
        pace: opts.kbitPerSecond
          ? createSlowLink({ kbitPerSecond: opts.kbitPerSecond })
          : undefined,
        // A legacy phone never opens the version channel.
        openVersion: opts.legacy ? () => {} : undefined,
      }),
      opts.legacy,
    );
    const answers = recordAnswers(network, { drives, events });
    if (opts.isProtocol6) {
      const { start } = network;
      network.start = (...args: Parameters<typeof start>) => {
        const [identity, onEvent, protocol] = args;
        start(identity, onEvent, protocol);
      };
    }
    networks.push(network);
    const deps = fakeStoreDeps({
      storageDir: dir,
      cacheDir: join(dir, "cache"),
      fs: opts.fs ?? nodeFs,
      deviceName: name,
      onChanged: (c) => changes.push(c),
      drives,
      network,
      peerProtocol: opts.isProtocol6 ? 6 : opts.peerProtocol,
      isFriend: (identity: string) => opts.friends?.includes(identity) ?? false,
      offerReachMs: opts.offerReachMs,
      enrolmentWaitMs: opts.enrolmentWaitMs,
      videoFetchBytes: opts.videoFetchBytes,
      isBlocked: opts.isBlocked,
      convert: opts.convert,
      isUnmetered: opts.isUnmetered,
      isComputer: opts.isPhone !== true,
      downloadsDir: join(dir, "downloads"),
      ...(opts.server ? { server: opts.server } : {}),
      ...(opts.pictures
        ? {
            pictureStore: createPictureStore({
              dir: join(dir, "profile-pictures"),
              files: nodeFs,
              paths: nodePath,
            }),
          }
        : {}),
      driveOpenTimeoutMs: 10_000,
      log: (e: P2pEvent) => events.push(e),
    });
    const store = createPhotoStore(deps);
    drives.onBlockSent(store.blockSent);
    await store.ready();
    let stopped = false;
    const p: Peer = {
      name,
      storageDir: dir,
      store,
      drives,
      network,
      changes,
      events,
      answers,
      loseConnections: (identity) => network.servingChanged(identity),
      albumKeyOf: (driveKey) => albumKeyOn({ storageDir: dir }, driveKey),
      stage(fileName, bytes) {
        const folder = join(dir, "cache", "imports", "originals");
        nodeFs.mkdirSync(folder, { recursive: true });
        const path = join(folder, fileName);
        nodeFs.writeFileSync(path, bytes);
        return path;
      },
      async stop() {
        if (stopped) return;
        stopped = true;
        live.delete(p);
        await store.close();
      },
    };
    live.add(p);
    return p;
  }

  return {
    bootstrap: testnet.bootstrap,
    writeFile(path, bytes) {
      mkdirSync(dirname(path), { recursive: true });
      writeFileSync(path, bytes);
    },
    peer,
    async destroy() {
      /* Every network goes down before any store closes, so no peer can
       * replicate into a store that is already closing. */
      for (const network of networks) await network.close().catch(() => {});
      for (const p of Array.from(live)) await p.stop();
      await testnet.destroy();
      for (const d of dirs) rmSync(d, { recursive: true, force: true });
    },
  };
}

/** Real DriveStores on one `hyperdht/testnet`. Each `world()` is its own mesh. */
export async function realDriveWorlds(): Promise<{
  world(): DriveWorld;
  destroy(): Promise<void>;
}> {
  const testnet = await createTestnet(3);
  const dirs: string[] = [];
  const worlds: DriveWorld[] = [];
  const allNodes: Array<{ swarm?: { destroy(): Promise<void> }; store: HyperDriveStore }> = [];

  function world(): DriveWorld {
    const topic = randomBytes(32);
    const nodes: Array<{ swarm?: any; store: HyperDriveStore }> = [];
    let connected = 0;

    return {
      async node() {
        const dir = trackTmpPath(mkdtempSync(join(tmpdir(), "justus-drive-")));
        dirs.push(dir);
        const me: { swarm?: any; store: HyperDriveStore } = {
          store: createHyperDriveStore(join(dir, "corestore")),
        };
        nodes.push(me);
        allNodes.push(me);
        await me.store.ready();
        return {
          get store() {
            return me.store;
          },
          async connect() {
            const swarm = new Hyperswarm({ bootstrap: testnet.bootstrap });
            swarm.on("connection", (conn: any) => {
              me.store.replicate(conn);
              conn.on("error", () => {});
            });
            try {
              await swarm.join(topic, { server: true, client: true }).flushed();
            } catch (error) {
              await swarm.destroy();
              throw error;
            }
            me.swarm = swarm;
            const peers = connected++;
            await eventually(
              async () => swarm.connections.size,
              (n) => n >= peers,
              "mesh connected",
              10_000,
            );
          },
          async disconnect() {
            if (me.swarm) connected--;
            await me.swarm?.destroy();
            me.swarm = undefined;
          },
          async restart() {
            if (me.swarm) connected--;
            await me.swarm?.destroy();
            me.swarm = undefined;
            await me.store.close();
            me.store = createHyperDriveStore(join(dir, "corestore"));
            await me.store.ready();
            return me.store;
          },
        };
      },
      async close() {
        for (const n of nodes) {
          await n.swarm?.destroy();
          await n.store.close();
        }
      },
    };
  }

  return {
    world() {
      const w = world();
      worlds.push(w);
      return w;
    },
    async destroy() {
      /* Every swarm in every world goes down before any store closes, so no
       * connection can replicate into a store that is already closing. */
      for (const node of allNodes) {
        await node.swarm?.destroy();
        node.swarm = undefined;
      }
      for (const w of worlds) await w.close();
      await testnet.destroy();
      for (const d of dirs) rmSync(d, { recursive: true, force: true });
    },
  };
}

/** Real PeerNetworks on one `hyperdht/testnet`. Each `world()` is its own set of nodes and topics. */
export async function realPeerWorlds(): Promise<{
  world(): PeerWorld;
  destroy(): Promise<void>;
}> {
  const testnet = await createTestnet(3);
  const worlds: PeerWorld[] = [];
  const dirs: string[] = [];

  function world(): PeerWorld {
    const nodes: Array<{ node: PeerNode; drives: HyperDriveStore }> = [];
    return {
      async node(opts) {
        const dir = trackTmpPath(mkdtempSync(join(tmpdir(), "justus-peer-")));
        dirs.push(dir);
        const drives = createHyperDriveStore(join(dir, "corestore"));
        await drives.ready();
        const identityKey = randomBytes(32).toString("hex");
        const events: PeerEvent[] = [];
        const build = () => {
          const network = createHyperPeerNetwork({
            bootstrap: testnet.bootstrap,
            replicate: (conn) => drives.replicate(conn),
            log: () => {},
            // A legacy phone never opens the version channel.
            openVersion: opts?.legacy ? () => {} : undefined,
          });
          network.start(identityKey, (e: PeerEvent) => events.push(e));
          return network;
        };
        let network = build();
        const node: PeerNode = {
          get network() {
            return network;
          },
          identityKey,
          events,
          async restart() {
            await network.close();
            network = build();
            return network;
          },
        };
        nodes.push({ node, drives });
        return node;
      },
      topic: () => randomBytes(32).toString("hex"),
      async close() {
        for (const n of nodes) await n.node.network.close();
        for (const n of nodes) await n.drives.close();
      },
    };
  }

  return {
    world() {
      const w = world();
      worlds.push(w);
      return w;
    },
    async destroy() {
      for (const w of worlds) await w.close();
      await testnet.destroy();
      for (const d of dirs) rmSync(d, { recursive: true, force: true });
    },
  };
}

export async function realWiredWorlds(): Promise<{
  world(): WiredWorld;
  destroy(): Promise<void>;
}> {
  const testnet = await createTestnet(3);
  const worlds: WiredWorld[] = [];
  const dirs: string[] = [];

  function world(): WiredWorld {
    const nodes: WiredNode[] = [];
    return {
      async node() {
        const dir = trackTmpPath(mkdtempSync(join(tmpdir(), "justus-wired-")));
        dirs.push(dir);
        const corestorePath = join(dir, "corestore");
        let drives = createHyperDriveStore(corestorePath);
        await drives.ready();
        const identityKey = (await drives.openOwn()).key;
        const events: PeerEvent[] = [];
        const build = () => {
          const network = createHyperPeerNetwork({
            bootstrap: testnet.bootstrap,
            replicate: (conn) => drives.replicate(conn),
            log: () => {},
          });
          network.start(identityKey, (e: PeerEvent) => events.push(e));
          return network;
        };
        let network = build();
        const node: WiredNode = {
          get drives() {
            return drives;
          },
          get network() {
            return network;
          },
          identityKey,
          events,
          async restart() {
            await network.close();
            await drives.close();
            drives = createHyperDriveStore(corestorePath);
            await drives.ready();
            network = build();
          },
        };
        nodes.push(node);
        return node;
      },
      topic: () => randomBytes(32).toString("hex"),
      async close() {
        for (const n of nodes) await n.network.close();
        for (const n of nodes) await n.drives.close();
      },
    };
  }

  return {
    world() {
      const w = world();
      worlds.push(w);
      return w;
    },
    async destroy() {
      for (const w of worlds) await w.close();
      await testnet.destroy();
      for (const d of dirs) rmSync(d, { recursive: true, force: true });
    },
  };
}
