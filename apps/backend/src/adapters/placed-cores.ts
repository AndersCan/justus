import Hypercore from "hypercore";
import Hyperdrive from "hyperdrive";

interface WantedCore {
  manifest?: unknown;
  key?: Uint8Array;
}

/** The part of a Corestore session that a Hyperdrive gets its cores from. */
interface CoreSource {
  get(wanted: WantedCore): unknown;
}

/** The part of a Hyperdrive that says which files' core it has. */
interface RawDrive {
  core: { manifest?: unknown; writable: boolean };
  once(event: "content-key", listener: (key: Uint8Array) => void): unknown;
}

export interface PlacedCores {
  /** The key of the drive this core belongs to, when a drive opened in this run has it. */
  driveOfCore(discoveryKey: string): string | undefined;
  /** Calls `listener` each time a core gets a drive. */
  onDrivePlaced(listener: (driveKey: string) => void): () => void;
  /** A Hyperdrive on `store` whose cores are placed before they open. */
  openDrive(store: CoreSource, options: OpenDriveOptions): any;
}

interface OpenDriveOptions {
  key: string;
  /** Opened by the store's own name instead of by key. */
  isOwn: boolean;
  albumKey: Uint8Array | undefined;
}

interface BlobsCoreOptions {
  driveKey: string;
  raw: RawDrive;
}

interface DriveOptions {
  driveKey: string;
}

function hexOfCore(key: Uint8Array): string {
  return Buffer.from(Hypercore.discoveryKey(Buffer.from(key))).toString("hex");
}

/** The blobs key that follows from the drive's own signers. Only a drive with a manifest has one. */
function workedOutBlobsKey(raw: RawDrive): Uint8Array | undefined {
  return raw.core.manifest ? (Hyperdrive.getContentKey(raw.core) ?? undefined) : undefined;
}

/**
 * Which drive each core belongs to. The header of a foreign drive is written by its holder, who can name
 * any core there, also one of somebody else's drive. So a core that only a header names gets no drive.
 * Every drive this app ever made has a manifest its files' core follows from, and that manifest is stored
 * with the drive's first block, before its header can be read.
 */
export function createPlacedCores(): PlacedCores {
  const placed = new Map<string, string>();
  const listeners = new Set<(driveKey: string) => void>();

  function place(key: Uint8Array, options: DriveOptions): void {
    const core = hexOfCore(key);
    if (placed.has(core)) return;
    placed.set(core, options.driveKey);
    for (const listener of listeners) listener(options.driveKey);
  }

  /** `wanted` is what Hyperdrive asks the store for: the blobs core by manifest, by key, or by name for an own old drive without a header. */
  function placeBlobs(wanted: WantedCore, options: BlobsCoreOptions): void {
    const { driveKey, raw } = options;
    const key = wanted.manifest ? Hypercore.key(wanted.manifest) : wanted.key;
    if (!key) {
      raw.once("content-key", (made: Uint8Array) => place(made, { driveKey }));
      return;
    }
    const workedOut = workedOutBlobsKey(raw);
    const isWorkedOut = workedOut !== undefined && hexOfCore(workedOut) === hexOfCore(key);
    if (raw.core.writable || isWorkedOut) place(key, { driveKey });
  }

  return {
    driveOfCore: (discoveryKey) => placed.get(discoveryKey),
    onDrivePlaced(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    openDrive(store, options: OpenDriveOptions) {
      const { key: driveKey, isOwn, albumKey } = options;
      const key = Buffer.from(driveKey, "hex");
      place(key, { driveKey });
      const raw = isOwn
        ? new Hyperdrive(store, { encryptionKey: albumKey })
        : new Hyperdrive(store, key, { encryptionKey: albumKey });
      // The constructor got the index core at once. What Hyperdrive gets from here on is the files' core.
      const get = store.get.bind(store);
      store.get = (wanted) => {
        placeBlobs(wanted, { driveKey, raw });
        return get(wanted);
      };
      return raw;
    },
  };
}
