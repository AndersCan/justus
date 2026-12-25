/**
 * Versions before 0.6.0 wrote a phone's drive for an album before there was an album key. With the key
 * such a drive can never be read. While it holds nothing but the phone's name, it is made again under the
 * same drive key: its own phone empties it, and other phones forget their copy.
 */
import { INDEX_START, type StoredCore } from "./stored-drives";
import Hyperdrive from "hyperdrive";

/** The one file such a drive starts with: the phone's name, written again right after the drive opens. */
const DEVICE_FILE = "/device.json";

interface IndexCore extends Pick<StoredCore, "ready" | "get" | "close" | "writable"> {
  readonly length: number;
}

/** A session of the store, for one drive. */
export interface PlainDriveStore {
  get(wanted: { name: string } | { key: Uint8Array }): IndexCore;
  close(): Promise<void>;
}

interface ClearableCore {
  readonly length: number;
  clear(start: number, end: number): Promise<unknown>;
}

/** The part of a Hyperdrive that says what is in it, and empties it. */
interface PlainDrive {
  readonly core: ClearableCore & { truncate(length: number): Promise<void> };
  readonly db: { close(): Promise<void> };
  ready(): Promise<void>;
  list(folder: string, options: { wait: false }): AsyncIterable<{ key: string }>;
  getBlobs(): Promise<{ core: ClearableCore }>;
  close(): Promise<void>;
}

interface PlainDriveOptions {
  /** The drive's key when it is another phone's; the store's own drive without one. */
  key?: Uint8Array;
  /** Runs on the drive when it was written plain and holds nothing but the phone's name. */
  empty(raw: PlainDrive): Promise<void>;
}

/** A session of its own for each call: a Hyperdrive closes the one it is on. */
type OpenStore = () => PlainDriveStore;

/** Without a key an encrypted block reads as noise, so only an index written plain starts like this. */
async function isPlainIndex(store: PlainDriveStore, options: PlainDriveOptions): Promise<boolean> {
  const { key } = options;
  const core = store.get(key ? { key } : { name: "db" });
  try {
    await core.ready();
    if (core.length === 0 || core.writable !== (key === undefined)) return false;
    const first = await core.get(0, { wait: false });
    return first !== null && INDEX_START.equals(first.subarray(0, INDEX_START.length));
  } finally {
    await core.close();
  }
}

/** Throws when the part of the index that says so is not on this phone. */
async function holdsOnlyName(raw: PlainDrive): Promise<boolean> {
  for await (const entry of raw.list("/", { wait: false })) {
    if (entry.key !== DEVICE_FILE) return false;
  }
  return true;
}

/** Resolves with whether `empty` ran. */
async function emptyIfUnused(openStore: OpenStore, options: PlainDriveOptions): Promise<boolean> {
  const store = openStore();
  try {
    if (!(await isPlainIndex(store, options))) return false;
  } finally {
    await store.close();
  }
  const plainStore = openStore();
  const raw: PlainDrive = new Hyperdrive(plainStore, options.key);
  try {
    await raw.ready();
    if (!(await holdsOnlyName(raw))) return false;
    await options.empty(raw);
    return true;
  } finally {
    await raw.close();
    // After a failed open the close above does nothing, and the index core would stay locked.
    await raw.db.close();
    await plainStore.close();
  }
}

/** Empties this phone's own drive in the store. It keeps its key, and other phones take over the new start. */
export function emptyPlainOwnDrive(openStore: OpenStore): Promise<boolean> {
  return emptyIfUnused(openStore, {
    async empty(raw) {
      // The name's blocks go first: a stop in between leaves a drive that is emptied next time.
      const { core: files } = await raw.getBlobs();
      await files.clear(0, files.length);
      await raw.core.truncate(0);
    },
  });
}

/** Forgets the copy of another phone's drive, so that it opens and takes what that phone has now. */
export function forgetPlainCopy(openStore: OpenStore, options: { key: string }): Promise<boolean> {
  return emptyIfUnused(openStore, {
    key: Buffer.from(options.key, "hex"),
    async empty(raw) {
      await raw.core.clear(0, raw.core.length);
    },
  });
}
