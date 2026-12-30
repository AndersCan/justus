import { PhotoError } from "../photo-error.ts";
import type { ClearedDeleted, Drive, DriveEntry, OpenResult } from "../ports/drive-store.ts";

/**
 * A drive whose album key this phone does not hold. It reads as empty and
 * refuses every write, so nothing is stored or served in the clear.
 */
export function lockedDrive(options: { key: string; discoveryKey: string }): Drive {
  const refuse = () => new Error(PhotoError.INVALID_KEY);
  const rejected = (): Promise<never> => Promise.reject(refuse());
  const noEntries = async function* (): AsyncGenerator<DriveEntry> {};
  return {
    key: options.key,
    discoveryKey: options.discoveryKey,
    readSmall: async () => undefined,
    readBytes: async () => undefined,
    download: async () => "missing",
    has: async () => false,
    wholeHere: () => Promise.resolve("unknown"),
    bytesHere: async () => 0,
    readRange: async () => ({ kind: "missing" }),
    writeStream: () => {
      throw refuse();
    },
    copyTo: rejected,
    put: rejected,
    del: rejected,
    clear: rejected,
    clearWhenIdle: rejected,
    sentWithin: () => Promise.resolve(false),
    heldByPeer: () => Promise.resolve("unknown"),
    keepOnly: async () => [refuse(), null] as OpenResult<{ olderVersionsCleared: boolean }>,
    clearDeleted: async () => [refuse(), null] as OpenResult<ClearedDeleted>,
    clearEveryVersion: () => Promise.resolve([null, { cleared: 0 }]),
    deletedSince: () => Promise.resolve([]),
    list: () => noEntries(),
    fetchIndex: async () => "nothing",
    createReadStream: () => {
      throw refuse();
    },
    onChange: () => () => {},
    stats: () => ({ length: 0, peers: 0 }),
    version: () => 0,
    writtenAt: async () => undefined,
    update: async () => {},
    updateFrom: () => Promise.resolve(false),
  };
}
