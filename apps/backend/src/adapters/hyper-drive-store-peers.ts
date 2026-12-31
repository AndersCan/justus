import type { HeldByPeer, SentBlock } from "../ports/drive-store";

/** Blocks from `from` up to, not including, `to`. */
export interface BlockSpan {
  from: number;
  to: number;
}

/** What this file uses of Hypercore's record of one connected phone. */
export interface BlockPeer {
  stream: { destroy(): void };
  remoteSynced: boolean;
  remoteContiguousLength: number;
  remoteBitfield: { get(index: number): boolean };
  wireWant: { send(range: { start: number; length: number; any: boolean }): unknown };
  stats: { wireBitfield: { rx: number } };
  remotePublicKey: Uint8Array;
}

export interface PeeredCore {
  peers?: BlockPeer[];
}

interface UploadingCore {
  on(event: "upload", listener: (index: number, bytes: number, to: BlockPeer) => void): unknown;
}

interface Sent {
  index: number;
  at: number;
  to: BlockPeer;
}

/** The longest time `SentLog` looks back. */
const REMEMBER_MS = 60_000;
const TRIM_MS = 10_000;

/** Hypercore keeps and sends the map of blocks in pages of this many. */
const MAP_PAGE_BLOCKS = 32_768;
const LOOK_MS = 20;

/** Which blocks of a drive's files went to which phone in the last minute. */
export interface SentLog {
  watch(core: UploadingCore): void;
  /** The phones that were sent a block of `span` in the last `ms`. */
  receivers(span: BlockSpan, ms: number): Set<BlockPeer>;
}

export function createSentLog(): SentLog {
  let log: Sent[] = [];
  let isTrimming = false;
  const watched = new WeakSet<UploadingCore>();

  /**
   * An entry keeps its whole connection in memory, so each goes once it is a minute old, also when nothing is sent
   * any more. One from the future was noted before the clock was set back.
   */
  function trimLater(): void {
    if (isTrimming) return;
    isTrimming = true;
    const timer = setTimeout(() => {
      isTrimming = false;
      const now = Date.now();
      log = log.filter((sent) => Math.abs(now - sent.at) < REMEMBER_MS);
      if (log.length > 0) trimLater();
    }, TRIM_MS);
    // The app and a test can end while it waits.
    timer.unref?.();
  }

  return {
    watch(core) {
      if (watched.has(core)) return;
      watched.add(core);
      core.on("upload", (index, _bytes, to) => {
        log.push({ index, at: Date.now(), to });
        trimLater();
      });
    },
    receivers(span, ms) {
      const since = Date.now() - ms;
      const found = log.filter(
        (sent) => sent.at >= since && sent.index >= span.from && sent.index < span.to,
      );
      return new Set(found.map((sent) => sent.to));
    },
  };
}

/** Nearly every smaller block is a note or a list of the album. The end of a photo can be one too, and is not counted. */
const LEAST_FILE_BLOCK = 4 * 1024;

interface DriveFiles {
  core: UploadingCore;
}

interface SendingDrive {
  key: Uint8Array;
  blobs?: DriveFiles | null;
  once(event: "blobs", listener: (files: DriveFiles) => void): unknown;
}

interface HearSentOptions {
  onSent: (block: SentBlock) => void;
}

/** From now on tells each block of a photo or video of the drive that is sent. Call it once per drive: each call tells all. */
export function hearSentBlocks(drive: SendingDrive, options: HearSentOptions): void {
  function listen(files: DriveFiles): void {
    files.core.on("upload", (_index, bytes, { remotePublicKey }) => {
      if (bytes < LEAST_FILE_BLOCK) return;
      try {
        options.onSent({ driveKey: hex(drive.key), peerKey: hex(remotePublicKey), bytes });
      } catch {
        // Whatever the listener throws stays out of hypercore.
      }
    });
  }
  if (drive.blobs) listen(drive.blobs);
  else drive.once("blobs", listen);
}

function hex(key: Uint8Array): string {
  return Buffer.from(key).toString("hex");
}

interface FetchingCore {
  on(event: "download", listener: (index: number) => void): unknown;
  clear(from: number, to: number): Promise<unknown>;
}

interface ClearedFile {
  path: string;
  span: BlockSpan;
}

/** Drops the blocks that were on their way when their file was cleared. */
export interface LateBlocks {
  /** Call before the clear. From then on a block of the file that arrives is deleted, until `wanted`. */
  drop(core: FetchingCore, file: ClearedFile): void;
  /** The file is read again: its blocks stay. */
  wanted(path: string): void;
}

export function createLateBlocks(): LateBlocks {
  const cleared = new Map<string, BlockSpan>();
  const watched = new WeakSet<FetchingCore>();
  return {
    drop(core, { path, span }) {
      cleared.set(path, span);
      if (watched.has(core)) return;
      watched.add(core);
      core.on("download", (index) => {
        const isLate = [...cleared.values()].some(({ from, to }) => index >= from && index < to);
        // A core that closed meanwhile gets nothing more.
        if (isLate) core.clear(index, index + 1).catch(() => {});
      });
    },
    wanted(path) {
      cleared.delete(path);
    },
  };
}

/** True when the phone said that it has every block of `span`. */
export function hasSpan(peer: BlockPeer, span: BlockSpan): boolean {
  const known = peer.remoteContiguousLength;
  for (let index = Math.max(span.from, known); index < span.to; index++) {
    if (!peer.remoteBitfield.get(index)) return false;
  }
  return true;
}

/** Asks a phone which blocks around `span` it has: on its own it tells only of the blocks from the first on. */
function askMap(peer: BlockPeer, span: BlockSpan): void {
  const start = Math.floor(span.from / MAP_PAGE_BLOCKS) * MAP_PAGE_BLOCKS;
  const pages = Math.ceil((span.to - start) / MAP_PAGE_BLOCKS);
  peer.wireWant.send({ start, length: pages * MAP_PAGE_BLOCKS, any: false });
}

interface Cores {
  /** The drive's file index. */
  index: PeeredCore;
  /** The bytes of its files. */
  files: PeeredCore;
}

interface HeldOptions {
  span: BlockSpan;
  timeoutMs: number;
}

/** Whether a connected phone has every block of `span`, as `Drive.heldByPeer` says it. */
export async function findHolder(cores: Cores, options: HeldOptions): Promise<HeldByPeer> {
  const { span, timeoutMs } = options;
  const deadline = Date.now() + timeoutMs;
  /** The phones asked for their map, each with the maps it had sent before. */
  const asked = new Map<BlockPeer, number>();

  function answered(peer: BlockPeer): boolean {
    const before = asked.get(peer);
    if (before !== undefined) return peer.stats.wireBitfield.rx > before;
    if (peer.remoteSynced) {
      asked.set(peer, peer.stats.wireBitfield.rx);
      askMap(peer, span);
    }
    return false;
  }

  while (true) {
    const peers = cores.files.peers ?? [];
    if (peers.some((peer) => hasSpan(peer, span))) return "yes";
    const sharing = new Set(peers.map((peer) => peer.stream));
    const isEachSharing = (cores.index.peers ?? []).every((peer) => sharing.has(peer.stream));
    if (peers.map(answered).every(Boolean) && isEachSharing) return "no";
    if (Date.now() >= deadline) {
      return isEachSharing && peers.every((peer) => asked.has(peer)) ? "no" : "unknown";
    }
    await new Promise((resolve) => setTimeout(resolve, LOOK_MS));
  }
}
