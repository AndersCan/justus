/** A phone whose app was changed: it asks for every core of an album it was given the keys of, and follows no list. */
import Corestore from "corestore";
import Hyperdrive from "hyperdrive";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { createHyperDriveStore } from "../src/adapters/hyper-drive-store.ts";
import { createHyperPeerNetwork } from "../src/adapters/hyper-peer-network.ts";
import { albumKeysIn, type Net } from "./p2p-scenarios.ts";
import { makeTmpDir } from "./tmp-dirs.ts";

/** One drive of an album: the core that lists its files and the one that holds them. */
export interface AlbumCores {
  driveKey: string;
  topic: string;
  index: string;
  files: string;
}

export interface ChangedAppOptions {
  net: Net;
  cores: AlbumCores[];
  /** The storage of a stopped phone whose identity it proves; a new identity without it. */
  identityDir?: string;
  /** Proves nobody when true. */
  isSilent?: boolean;
  /** The swarm key of the only phone it exchanges cores with. */
  onlyWith?: string;
  /** Asks for one block at a time, with this pause between them, instead of everything at once. */
  pauseMs?: number;
}

const running: (() => Promise<void>)[] = [];

export async function closeChangedApps(): Promise<void> {
  for (const close of running.splice(0).toReversed()) await close();
}

function hexOf(bytes: Uint8Array): string {
  return Buffer.from(bytes).toString("hex");
}

interface CoresInOptions {
  storageDir: string;
  driveKeys: string[];
}

/** The cores of these drives, read from the storage of a stopped phone that was in the album. */
export async function coresIn(options: CoresInOptions): Promise<AlbumCores[]> {
  const { storageDir, driveKeys } = options;
  const saved = readFileSync(join(storageDir, "justus.json"), "utf8");
  const store: any = new Corestore(join(storageDir, "corestore"));
  const cores: AlbumCores[] = [];
  try {
    for (const driveKey of driveKeys) {
      const [albumKey] = albumKeysIn(saved, { driveKey });
      const drive: any = new Hyperdrive(store.session(), Buffer.from(driveKey, "hex"), {
        encryptionKey: albumKey === undefined ? undefined : Buffer.from(albumKey, "hex"),
      });
      await drive.ready();
      const blobs = await drive.getBlobs();
      cores.push({
        driveKey,
        topic: hexOf(drive.discoveryKey),
        index: driveKey,
        files: hexOf(blobs.core.key),
      });
      await drive.close();
    }
  } finally {
    await store.close();
  }
  return cores;
}

interface AskSlowlyOptions {
  pauseMs: number;
  isClosed: () => boolean;
}

async function askSlowly(core: any, options: AskSlowlyOptions): Promise<void> {
  const { pauseMs, isClosed } = options;
  for (let index = 0; !isClosed(); ) {
    const block = await core.get(index, { timeout: 1_000 }).catch(() => null);
    if (block !== null) index += 1;
    await new Promise((resolve) => setTimeout(resolve, pauseMs));
  }
}

/** Starts with an empty store, so every block it holds came over the network. */
export async function changedApp(options: ChangedAppOptions) {
  const { net, cores, identityDir, isSilent = false, onlyWith, pauseMs } = options;
  const signer = createHyperDriveStore(
    join(identityDir ?? makeTmpDir("justus-changed-id-"), "corestore"),
  );
  await signer.ready();
  const own = await signer.openOwn();
  const store: any = new Corestore(makeTmpDir("justus-changed-"));
  await store.ready();
  let isClosed = false;

  const wanted = new Map<string, any>();
  for (const { driveKey, index, files } of cores) {
    for (const [part, key] of [
      ["index", index],
      ["files", files],
    ] as const) {
      const core = store.get({ key: Buffer.from(key, "hex") });
      await core.ready();
      wanted.set(`${driveKey.slice(0, 8)} ${part}`, core);
      if (pauseMs === undefined) core.download({ start: 0, end: -1 });
      else void askSlowly(core, { pauseMs, isClosed: () => isClosed });
    }
  }

  const network = createHyperPeerNetwork({
    bootstrap: net.bootstrap as string[],
    replicate(conn: any) {
      if (onlyWith === undefined || hexOf(conn.remotePublicKey) === onlyWith) store.replicate(conn);
    },
    ...(isSilent ? {} : { identity: signer }),
    log: () => {},
  });
  network.start(own.key, () => {});
  for (const { topic } of cores) network.join(topic, { server: true });
  running.push(async () => {
    isClosed = true;
    await network.close();
    await store.close();
    await signer.close();
  });

  return {
    identity: own.key,
    connections: () => network.connectionCount(),
    /** How many blocks it holds of each core; a core it holds nothing of is left out. */
    async blocks(): Promise<Record<string, number>> {
      const held: Record<string, number> = {};
      for (const [name, core] of wanted) {
        let count = 0;
        for (let index = 0; index < core.length; index++) if (await core.has(index)) count += 1;
        if (count > 0) held[name] = count;
      }
      return held;
    },
  };
}
