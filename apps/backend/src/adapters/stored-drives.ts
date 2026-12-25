/** Finds drives by what this device has on its disk, for records that do not name them. */
import type { StoredDrive } from "../ports/drive-store";

/** How a Hyperdrive's index starts, once decrypted with the right key: a protobuf header with the protocol's name first. */
const INDEX_START = Buffer.from("\n\bhyperbee");

interface StoredCore {
  key: Uint8Array;
  /** Known once `ready`: this device has the key to sign with. */
  writable: boolean;
  ready(): Promise<void>;
  /** Null when the block is not on this device. */
  get(index: number, options: { wait: false }): Promise<Uint8Array | null>;
  close(): Promise<void>;
}

export interface StoredCores {
  /** The discovery key of every core on the disk. */
  list(): AsyncIterable<Uint8Array>;
  get(options: { discoveryKey: Uint8Array; encryptionKey?: Uint8Array; active: false }): StoredCore;
}

interface UnderOptions {
  albumKey: Uint8Array;
}

async function isIndex(core: StoredCore): Promise<boolean> {
  try {
    await core.ready();
    const first = await core.get(0, { wait: false });
    return first !== null && INDEX_START.equals(first.subarray(0, INDEX_START.length));
  } catch {
    // Another album's core, or one of a kind that this key does not open.
    return false;
  }
}

export async function storedDrivesUnder(
  cores: StoredCores,
  options: UnderOptions,
): Promise<StoredDrive[]> {
  const found: StoredDrive[] = [];
  for await (const discoveryKey of cores.list()) {
    const core = cores.get({ discoveryKey, encryptionKey: options.albumKey, active: false });
    if (await isIndex(core)) {
      found.push({ key: Buffer.from(core.key).toString("hex"), isOwn: core.writable });
    }
    await core.close().catch(() => {});
  }
  return found;
}

export interface StoredPlainEntriesOptions {
  discoveryKey: Uint8Array;
  /** Lists the drive's paths; called only once its index is known to be plain. */
  listPaths: () => AsyncIterable<string>;
}

async function plainPaths(cores: StoredCores, options: StoredPlainEntriesOptions): Promise<string[] | undefined> {
  const wanted = Buffer.from(options.discoveryKey).toString("hex");
  let isOnDisk = false;
  for await (const stored of cores.list()) {
    if (Buffer.from(stored).toString("hex") === wanted) isOnDisk = true;
  }
  if (!isOnDisk) return undefined;
  const core = cores.get({ discoveryKey: options.discoveryKey, active: false });
  const isPlainIndex = await isIndex(core);
  await core.close().catch(() => {});
  if (!isPlainIndex) return undefined;
  const paths: string[] = [];
  for await (const path of options.listPaths()) paths.push(path);
  return paths;
}

/**
 * The paths of a drive on this disk that was written without a key, or undefined when there is no such
 * drive: no core for this discovery key, or its first block is not an index without a key. The core is
 * looked up in `cores.list()` before it is opened, so nothing new is created on the disk. Never throws.
 */
export function storedPlainEntries(
  cores: StoredCores,
  options: StoredPlainEntriesOptions,
): Promise<string[] | undefined> {
  return plainPaths(cores, options).catch(() => undefined);
}
