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

/** Told which drive a core belongs to now. `isMoved`: until now the core passed for a drive of its own. */
export type PlacedListener = (driveKey: string, options: { isMoved: boolean }) => void;

/** How a core on the disk was made. */
interface StoredInfo {
  auth?: { key: Uint8Array; manifest?: unknown };
}

/** The part of the store's disk that says which cores it has. */
export interface CoreShelf {
  createDiscoveryKeyStream(): AsyncIterable<Uint8Array>;
  getInfos(
    discoveryKeys: Uint8Array[],
    options: { auth: true; head: false; hints: false },
  ): Promise<readonly (StoredInfo | undefined)[]>;
}

export interface PlacedCores {
  /** The key of the drive this core belongs to, when it follows from the disk or a drive opened in this run has it. */
  driveOfCore(discoveryKey: string): string | undefined;
  /** Calls `listener` each time a core gets a drive. */
  onDrivePlaced(listener: PlacedListener): () => void;
  /**
   * Places every files' core on the disk whose drive is there too. To be done before the first peer is
   * answered: an album can list somebody's files' core as if it were a drive, and until that person's own
   * drive opens nothing else would say what it is.
   */
  placeStored(shelf: CoreShelf): Promise<void>;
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

interface PlaceOptions {
  driveKey: string;
  /** It follows from the drive's own signers, so it holds over a core that was only opened as a drive. */
  isWorkedOut: boolean;
}

function hexOf(bytes: Uint8Array): string {
  return Buffer.from(bytes).toString("hex");
}

function hexOfCore(key: Uint8Array): string {
  return hexOf(Hypercore.discoveryKey(Buffer.from(key)));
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
  const listeners = new Set<PlacedListener>();

  function place(key: Uint8Array, options: PlaceOptions): void {
    const { driveKey, isWorkedOut } = options;
    const core = hexOfCore(key);
    const before = placed.get(core);
    const isSettled = before !== undefined && !isWorkedOut;
    if (isSettled || before === driveKey) return;
    placed.set(core, driveKey);
    for (const listener of listeners) listener(driveKey, { isMoved: before !== undefined });
  }

  /** `wanted` is what Hyperdrive asks the store for: the blobs core by manifest, by key, or by name for an own old drive without a header. */
  function placeBlobs(wanted: WantedCore, options: BlobsCoreOptions): void {
    const { driveKey, raw } = options;
    const key = wanted.manifest ? Hypercore.key(wanted.manifest) : wanted.key;
    if (!key) {
      raw.once("content-key", (made: Uint8Array) => {
        place(made, { driveKey, isWorkedOut: false });
      });
      return;
    }
    const workedOut = workedOutBlobsKey(raw);
    const isWorkedOut = workedOut !== undefined && hexOfCore(workedOut) === hexOfCore(key);
    if (raw.core.writable || isWorkedOut) place(key, { driveKey, isWorkedOut });
  }

  return {
    driveOfCore: (discoveryKey) => placed.get(discoveryKey),
    onDrivePlaced(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    async placeStored(shelf) {
      const stored = new Map<string, Uint8Array>();
      for await (const core of shelf.createDiscoveryKeyStream()) {
        stored.set(hexOf(core), core);
      }
      const infos = await shelf.getInfos([...stored.values()], {
        auth: true,
        head: false,
        hints: false,
      });
      for (const info of infos) {
        const made = info?.auth;
        if (!made?.manifest) continue;
        // Null for a core that is no drive's index, or a drive from before manifests had versions.
        const files: Uint8Array | null = Hyperdrive.getContentKey(made.manifest, made.key);
        const isHere = files !== null && stored.has(hexOfCore(files));
        if (isHere) place(files, { driveKey: hexOf(made.key), isWorkedOut: true });
      }
    },
    openDrive(store, options: OpenDriveOptions) {
      const { key: driveKey, isOwn, albumKey } = options;
      const key = Buffer.from(driveKey, "hex");
      place(key, { driveKey, isWorkedOut: false });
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
