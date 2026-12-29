import { LOCAL_LOOKUP_MS, eachWithin, withinOrThrow } from "./drive-range";

/** How long reads together wait for connected peers to send one missing part before they go through an older version. */
const MISSING_WAIT_MS = 5_000;

/** Looks in the index without waiting; `onseq` hears each block it asks for. */
interface LocalLookup {
  wait: false;
  onseq?: (block: number) => void;
}

/** Blocks of the files' bytes. */
interface MissingBytes {
  core: any;
  start: number;
  end: number;
}

/** What a version lacks for a read. */
interface Missing {
  /** The version just before this block does without it. */
  block: number;
  /** Set when the index itself is here. */
  bytes?: MissingBytes;
}

/**
 * What a read needs of the version it goes through: gives what is missing, or throws when a block
 * of the index is not here.
 */
export type Need = (from: any, lookup: LocalLookup) => Promise<Missing | undefined>;

/** True when every block of the index that a version can need is here, without looking anything up. */
function isIndexHere(raw: any, version: number): boolean {
  return version <= raw.core.contiguousLength;
}

/** The version's last block alone: a listing waits for the others itself. */
export function lastBlock(raw: any): Need {
  return async (from) => {
    const block: number = from.version - 1;
    return (await raw.core.has(block)) ? undefined : { block };
  };
}

/** Every entry of a folder. */
export function wholeFolder(raw: any, dir: string): Need {
  return async (from, lookup) => {
    if (isIndexHere(raw, from.version)) return undefined;
    for await (const _ of eachWithin(from.list(dir, lookup), { ms: LOCAL_LOOKUP_MS }));
    return undefined;
  };
}

/** The entry of a file. */
export function entryOf(raw: any, path: string): Need {
  return async (from, lookup) => {
    if (!isIndexHere(raw, from.version)) await from.entry(path, lookup);
    return undefined;
  };
}

interface SmallFile {
  path: string;
  maxBytes: number;
}

/** The entry of a small file and its bytes. A file over `maxBytes` is not read, so its bytes are not needed. */
export function smallFile(raw: any, file: SmallFile): Need {
  return async (from, lookup) => {
    const node = await from.entry(file.path, lookup);
    const blob = node?.value?.blob;
    if (!blob || blob.byteLength > file.maxBytes) return undefined;
    // The first block names the store of the bytes; asking for the store waits for that block.
    if (!(await raw.core.has(0))) return { block: 0 };
    const { core } = await raw.getBlobs();
    const start: number = blob.blockOffset;
    const end: number = start + blob.blockLength;
    if (await core.has(start, end)) return undefined;
    return { block: node.seq, bytes: { core, start, end } };
  };
}

/** All of `needs`. */
export function allOf(needs: readonly Need[]): Need {
  return async (from, lookup) => {
    for (const need of needs) {
      const missing = await need(from, lookup);
      if (missing) return missing;
    }
    return undefined;
  };
}

function isBlockMissing(thrown: unknown): boolean {
  return thrown instanceof Error && "code" in thrown && thrown.code === "BLOCK_NOT_AVAILABLE";
}

interface AtVersion {
  version: number;
  need: Need;
  /** As in `ReadableVersionsOptions`. */
  copy?: any;
}

/**
 * What `need` lacks at a version, or undefined when this device can answer there. Looked up in a
 * checkout of its own unless the index is whole: hyperbee reads a block under a lock, and a read that
 * waits for a peer keeps it.
 */
async function missingAt(raw: any, options: AtVersion): Promise<Missing | undefined> {
  const { version, need, copy } = options;
  const newest = copy ? copy.version : raw.core.length;
  if (version === newest && isIndexHere(raw, version)) return need(copy ?? raw, { wait: false });
  const asked = new Set<number>();
  const from = raw.checkout(version);
  try {
    await from.ready();
    return await need(from, { wait: false, onseq: (block) => asked.add(block) });
  } catch (thrown: unknown) {
    for (const block of asked) if (!(await raw.core.has(block))) return { block };
    if (!isBlockMissing(thrown)) throw thrown;
  } finally {
    await from.close();
  }
  // The block came between the lookup and the check: what the read needs may be here now.
  return missingAt(raw, options);
}

/** Gives true when `range` came within `ms`. */
function cameIn(range: { done(): Promise<unknown> }, ms: number): Promise<boolean> {
  return withinOrThrow(range.done(), { ms }).then(
    () => true,
    () => false,
  );
}

interface Wanted {
  /** When a read first asked for it. */
  since: number;
  range: { done(): Promise<unknown>; destroy(): void };
}

interface WantedBlocksOptions {
  /** Told when a block came that a read no longer waited for. */
  onLate: () => void;
}

interface ReadableVersionsOptions extends WantedBlocksOptions {
  /** A checkout of the drive: no version after its own is looked at. */
  copy?: any;
}

/**
 * The missing blocks of the index that reads asked connected peers for. Each stays asked for until it
 * comes, and all reads together wait for it once: a peer that lacks a block or refuses it never says so.
 */
function createWantedBlocks(raw: any, options: WantedBlocksOptions) {
  const wanted = new Map<number, Wanted>();

  function ask(block: number): Wanted {
    const known = wanted.get(block);
    if (known) return known;
    const want = {
      since: Date.now(),
      range: raw.core.download({ start: block, end: block + 1 }),
    };
    wanted.set(block, want);
    want.range.done().then(
      () => {
        // Forgotten ones are nobody's any more.
        if (wanted.get(block) !== want) return;
        wanted.delete(block);
        options.onLate();
      },
      () => wanted.delete(block),
    );
    return want;
  }

  /** True when the block came within `ms`. */
  async function comes(block: number, ms: number): Promise<boolean> {
    const { since, range } = ask(block);
    const left = Math.min(ms, since + MISSING_WAIT_MS - Date.now());
    return left > 0 && cameIn(range, left);
  }

  /** Stops asking: what this device cleared must not come back. */
  function forget(): void {
    const old = [...wanted.values()];
    wanted.clear();
    for (const { range } of old) range.destroy();
  }
  return { comes, forget };
}

/** True when the bytes came within `ms`. Not asked for any longer than that: a read that gave up brings no bytes. */
async function bytesCome(bytes: MissingBytes, ms: number): Promise<boolean> {
  const { core, start, end } = bytes;
  const range = core.download({ start, end });
  const isHere = await cameIn(range, Math.min(ms, MISSING_WAIT_MS));
  range.destroy();
  return isHere;
}

interface FindOptions {
  need: Need;
  /** How long this read waits at most for connected peers. */
  waitMs: number;
  /** The version to start at, instead of the newest. */
  from?: number;
}

export function createReadableVersions(raw: any, options: ReadableVersionsOptions) {
  const { copy } = options;
  const blocks = createWantedBlocks(raw, options);

  /** True when a connected peer sent what is missing within `ms`. */
  function comes({ block, bytes }: Missing, ms: number): Promise<boolean> | boolean {
    if (ms <= 0 || (raw.core.peers?.length ?? 0) === 0) return false;
    return bytes ? bytesCome(bytes, ms) : blocks.comes(block, ms);
  }

  interface LackOptions {
    version: number;
    need: Need;
    deadline: number;
  }

  /** What a version still lacks for `need` after connected peers were asked for it until `deadline`. */
  async function lackAt({ version, need, deadline }: LackOptions): Promise<Missing | undefined> {
    while (true) {
      const isLastHere = await raw.core.has(version - 1);
      const missing = isLastHere
        ? await missingAt(raw, { version, need, copy })
        : { block: version - 1 };
      if (missing === undefined || !(await comes(missing, deadline - Date.now()))) return missing;
    }
  }

  function newestVersion(): number {
    return copy ? copy.version : raw.core.length;
  }

  /** Whether `need` finds everything here at the newest version, after asking connected peers for what is missing. */
  async function isNewestHere({ need, waitMs }: FindOptions): Promise<boolean> {
    const version = newestVersion();
    if (version <= 1) return false;
    const lack = await lackAt({ version, need, deadline: Date.now() + waitMs });
    return lack === undefined;
  }

  /**
   * The newest version at which `need` finds everything here, after asking connected peers for what is
   * missing; undefined when there is none. A part that a version lacks is in every version since it was
   * written, so the search goes on just before it. It can pass by a version whose lookup does without that part.
   */
  async function find(options: FindOptions): Promise<number | undefined> {
    const { need, waitMs, from = newestVersion() } = options;
    const deadline = Date.now() + waitMs;
    let version = from;
    // Version 1 is the header alone: nothing was ever here.
    while (version > 1) {
      const lack = await lackAt({ version, need, deadline });
      if (lack === undefined) return version;
      version = lack.block;
    }
    return undefined;
  }
  return { find, isNewestHere, forget: blocks.forget };
}
