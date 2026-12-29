import { LOCAL_LOOKUP_MS, eachWithin, withinOrThrow } from "./drive-range";

/** How long reads together wait for connected peers to send one missing part before they go through an older version. */
const MISSING_WAIT_MS = 5_000;

/** Looks in the index without waiting; `onseq` hears each block it asks for. */
interface LocalLookup {
  wait: false;
  onseq?: (block: number) => void;
}

/** Blocks of a small file's bytes. */
interface MissingBytes {
  path: string;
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
    return { block: node.seq, bytes: { path: file.path, core, start, end } };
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
  /** The first block asked for. */
  start: number;
  /** When a read first waited for it with a peer connected. */
  since?: number;
  range: { done(): Promise<unknown>; destroy(): void };
}

interface WantedPartsOptions {
  /** Told when a part came that a read no longer waited for. */
  onLate: () => void;
}

interface ReadableVersionsOptions extends WantedPartsOptions {
  /** A checkout of the drive: no version after its own is looked at. */
  copy?: any;
}

/**
 * The missing parts that reads asked for: blocks of the index by number, and the bytes of small files by path. Each
 * stays asked for until it comes, from whichever phone that is: one that lacks a part or refuses it never says so.
 */
function createWantedParts(raw: any, options: WantedPartsOptions) {
  const wanted = new Map<number | string, Wanted>();

  function drop(key: number | string): void {
    const old = wanted.get(key);
    wanted.delete(key);
    old?.range.destroy();
  }

  function ask(key: number | string, part: Omit<MissingBytes, "path">): Wanted {
    const known = wanted.get(key);
    // Of a file only the newest bytes a read asked for.
    if (known && known.start >= part.start) return known;
    drop(key);
    const { core, start, end } = part;
    const want: Wanted = { start, range: core.download({ start, end }) };
    wanted.set(key, want);
    function settle(): boolean {
      // Forgotten ones are nobody's any more.
      return wanted.get(key) === want && wanted.delete(key);
    }
    want.range.done().then(() => settle() && options.onLate(), settle);
    return want;
  }

  /** Asks for a block of the index; true when it came within `ms`. All reads together wait for it once. */
  async function blockComes(block: number, ms: number): Promise<boolean> {
    const want = ask(block, { core: raw.core, start: block, end: block + 1 });
    want.since ??= Date.now();
    const left = Math.min(ms, want.since + MISSING_WAIT_MS - Date.now());
    return left > 0 && cameIn(want.range, left);
  }

  /** Stops asking: what this device cleared must not come back. */
  function forget(): void {
    for (const key of [...wanted.keys()]) drop(key);
  }

  /** Stops asking for the bytes of files that do not start at one of `starts`. */
  function forgetBytesBut(starts: ReadonlySet<number>): void {
    for (const [key, { start }] of [...wanted]) {
      if (typeof key === "string" && !starts.has(start)) drop(key);
    }
  }
  return { ask, blockComes, forget, forgetBytesBut };
}

interface FindOptions {
  need: Need;
  /** How long this read waits at most for connected peers. */
  waitMs: number;
  /**
   * Whether the bytes that do not come in time stay asked for, also when no peer is connected: `onLate` tells when
   * they came. Asked when the read gives up, as the drive can be closed by then.
   */
  keepsAsking?: () => boolean;
}

export function createReadableVersions(raw: any, options: ReadableVersionsOptions) {
  const { copy } = options;
  const parts = createWantedParts(raw, options);

  interface WaitOptions {
    deadline: number;
    keepsAsking?: FindOptions["keepsAsking"];
  }

  /** True when a connected peer sent what is missing before the deadline. */
  async function comes({ block, bytes }: Missing, options: WaitOptions): Promise<boolean> {
    const isConnected = (raw.core.peers?.length ?? 0) > 0;
    const ms = isConnected ? options.deadline - Date.now() : 0;
    if (!bytes) return ms > 0 && parts.blockComes(block, ms);
    // A read that waits for no phone asks none.
    if (ms <= 0 && !options.keepsAsking) return false;
    const { core, start, end } = bytes;
    const range = core.download({ start, end });
    const isHere = ms > 0 && (await cameIn(range, Math.min(ms, MISSING_WAIT_MS)));
    // Before this read lets go of them, so what is on its way still comes.
    if (!isHere && options.keepsAsking?.()) parts.ask(bytes.path, bytes);
    range.destroy();
    return isHere;
  }

  interface LackOptions extends WaitOptions {
    version: number;
    need: Need;
  }

  /** What a version still lacks for `need` after connected peers were asked for it until `deadline`. */
  async function lackAt(options: LackOptions): Promise<Missing | undefined> {
    const { version, need } = options;
    while (true) {
      const isLastHere = await raw.core.has(version - 1);
      const missing = isLastHere
        ? await missingAt(raw, { version, need, copy })
        : { block: version - 1 };
      if (missing === undefined || !(await comes(missing, options))) return missing;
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
    const { need, waitMs, keepsAsking } = options;
    const deadline = Date.now() + waitMs;
    let version = newestVersion();
    // Version 1 is the header alone: nothing was ever here.
    while (version > 1) {
      const lack = await lackAt({ version, need, deadline, keepsAsking });
      if (lack === undefined) return version;
      version = lack.block;
    }
    return undefined;
  }
  return { find, isNewestHere, forget: parts.forget, forgetBytesBut: parts.forgetBytesBut };
}
