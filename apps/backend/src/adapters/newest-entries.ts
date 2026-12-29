/** What Hyperdrive puts before a file's path in its index. */
export const INDEX_KEY_PREFIX = "files\0";

/** An entry of the index, as Hyperdrive gives it; without a value it deletes the file. */
interface IndexEntry {
  key: string;
  value: any;
}

/** Far more than an album of one person has. A changed client can sign any length. */
const MAX_BLOCKS_READ = 200_000;

interface NewestEntriesOptions {
  /** A checkout of the drive: no entry after its version is given. */
  copy?: any;
}

/** What the blocks of the index say that were looked at. */
interface Known {
  /** By file, the last block here that writes or deletes it. */
  blocks: Map<string, number>;
  /** Blocks to look at: at first all of them, then each one that arrives. */
  unread: number[];
  reading?: Promise<void>;
  onDownload: (block: number) => void;
}

/**
 * Finds the newest entry of a file by the blocks of the index that are here. The index is a tree, and the way
 * to a file in it can go by a block that never came while the file's own entry is here. The first search reads
 * every block that is here, the next ones only what arrived since.
 */
export function createNewestEntries(raw: any, options: NewestEntriesOptions) {
  const { copy } = options;
  let known: Known | undefined;

  function start(): Known {
    const { length } = raw.core;
    const count = Math.min(length, MAX_BLOCKS_READ);
    // The newest ones, and the last is read first.
    const unread = Array.from({ length: count }, (_, at) => length - count + at);
    function onDownload(block: number): void {
      unread.push(block);
    }
    raw.core.on("download", onDownload);
    return { blocks: new Map(), unread, onDownload };
  }

  function entryAt(block: number): Promise<IndexEntry | undefined> {
    return raw.db.getBySeq(block, { wait: false }).catch(() => undefined);
  }

  async function readArrived({ blocks, unread }: Known): Promise<void> {
    for (let block = unread.pop(); block !== undefined; block = unread.pop()) {
      const isAfterCopy = copy !== undefined && block >= copy.version;
      // Block 0 is the header of the index.
      if (block === 0 || isAfterCopy || !(await raw.core.has(block))) continue;
      const entry = await entryAt(block);
      if (entry && block > (blocks.get(entry.key) ?? 0)) blocks.set(entry.key, block);
    }
  }

  /** The newest entry of `path` that is here. Never waits for a peer. */
  async function find(path: string): Promise<IndexEntry | undefined> {
    known ??= start();
    const now = known;
    now.reading ??= readArrived(now).finally(() => {
      now.reading = undefined;
    });
    await now.reading;
    const key = INDEX_KEY_PREFIX + path;
    const block = now.blocks.get(key);
    const entry = block === undefined ? undefined : await entryAt(block);
    return entry?.key === key ? entry : undefined;
  }

  /** For when blocks were cleared, and at the end: also stops listening. */
  function forget(): void {
    if (known) raw.core.removeListener("download", known.onDownload);
    known = undefined;
  }
  return { find, forget };
}
