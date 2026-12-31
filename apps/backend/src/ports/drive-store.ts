/**
 * The drive storage boundary (#200): everything the app needs from Corestore
 * and Hyperdrive, and nothing else. Keys are lowercase hex strings. Replication
 * is not part of the port: the adapter exposes `replicate` for the composition
 * root to hand to the network.
 */
export type DriveEntry = {
  path: string;
  /** Real byte length of the blob. */
  size: number;
  metadata: Record<string, unknown>;
  /** The drive's version that this copy of the file came with, as `writtenAt` gives it. */
  version?: number;
};

export type ByteStream = {
  on(event: "data" | "end" | "error" | "close", listener: (...args: any[]) => void): unknown;
};

/** Bytes of one file. `destroy` ends it early and stops fetching what is still missing; with an error the reader gets that error. */
export type RangeStream = ByteStream &
  AsyncIterable<Uint8Array> & {
    destroy(error?: Error): void;
  };

export type ByteRange = {
  /** First byte wanted. */
  start: number;
  /** Last byte wanted, inclusive as in an HTTP range; past the end means the last byte. */
  end: number;
};

export type ReadRangeOptions = ByteRange & { timeoutMs: number; patient?: true };

/** What `Drive.readRange` found. "outside": the file has no byte at `start`. "timedOut": the entry or the first bytes did not arrive in time. */
export type RangeRead =
  | { kind: "missing" }
  | { kind: "timedOut" }
  | { kind: "outside"; size: number; metadata: Record<string, unknown> }
  | ({
      kind: "open";
      size: number;
      metadata: Record<string, unknown>;
      stream: RangeStream;
    } & ByteRange);

/** One file being written piece by piece. The file does not exist, and an older one at its path stays, until `end` resolves. */
export type DriveWriter = {
  /** Resolves when the drive takes more. The caller may reuse `chunk` then. */
  write(chunk: Uint8Array): Promise<void>;
  end(): Promise<void>;
  /** Gives up and deletes what was written. Does nothing after `end` resolved. Safe to call again. */
  abort(): Promise<void>;
};

/** What `Drive.copyTo` did. Nothing is left on the target unless "copied". */
export type CopyResult = "copied" | "missing" | "timedOut";

/** What `Drive.download` found. */
export type DownloadResult = "here" | "missing" | "timedOut";

/** What `Drive.wholeHere` found. */
export type WholeHere =
  /** Every byte is here, and the file has the size that was asked for. */
  | "here"
  /** Certainly not all of it is here, or the newest version has no such file. */
  | "notHere"
  /**
   * It could not be told, or the file has another size. Keep the photo and its note, never say yes to a phone that
   * asks, and ask again later: at the next listing is soon enough.
   */
  | "unknown";

export interface WholeHereOptions {
  /** The size of the file, as its record or the list says it. Left out for a small picture: no record says its size. */
  bytes?: number;
}

/** What `Drive.heldByPeer` found. */
export type HeldByPeer = "yes" | "no" | "unknown";

/**
 * A clean-up of the store failed on a write, and the store still takes no writes or clears. Each one tries again
 * first, so it can end by itself. Reads go on. Tell the person to close Justus and open it again.
 */
export class StoreLockedError extends Error {
  constructor(options?: { cause: unknown }) {
    super("the store takes no writes", options);
    this.name = "StoreLockedError";
  }
}

export type ListOptions = { wait?: boolean; older?: false } | { wait: false; older: true };

export interface ReadSmallOptions {
  timeoutMs: number;
  older?: false;
  /**
   * Asks no other phone: the file as this device has it. One it knows nothing of reads as missing, or throws. One that
   * is here and did not come in time throws.
   */
  wait?: false;
}

export interface ClearDeletedOptions {
  timeoutMs: number;
  /** Asked with every path of the version that would be kept: true clears nothing. */
  keepsAll?: (paths: ReadonlySet<string>) => boolean;
  /** Runs to its end before anything is cleared, with every path that is kept. False clears nothing. */
  beforeClear?: (paths: ReadonlySet<string>) => Promise<boolean>;
}

export interface DeletedSinceOptions {
  dir: string;
  /** The longest wait for one part of the file index that is not here. */
  timeoutMs: number;
}

/** A file as it was before it was deleted. `version` is the last one that has it. */
export type DeletedEntry = DriveEntry & { version: number };

export interface ClearedDeleted {
  paths: ReadonlySet<string>;
  /** The version `paths` are of; undefined when the drive changed meanwhile. */
  version?: number;
  /** `keepsAll` said so: nothing was cleared. */
  keptAll?: true;
  /** `beforeClear` was not ready: nothing was cleared. */
  isPostponed?: true;
}

export type Drive = {
  key: string;
  discoveryKey: string;
  /**
   * utf8 text, or undefined when missing or larger than `maxBytes`. The size is checked before the blob downloads.
   * A file whose newest version cannot be read reads as it was before, or as missing. With `older: false` that
   * throws a timeout (see `isTimeout`), and so does a file that is too large: undefined then means that there is
   * no such file.
   */
  readSmall(path: string, maxBytes: number, opts?: ReadSmallOptions): Promise<string | undefined>;
  readBytes(path: string): Promise<Uint8Array | undefined>;
  /**
   * Makes sure this device has the bytes of `path`, fetching them from a peer if needed; returns no bytes.
   * "missing": the latest version has no such file. "timedOut": the entry did not arrive
   * within `timeoutMs`, or no new part of the file did for that long: a slow file that keeps
   * coming never times out. Other failures throw.
   */
  download(path: string, opts: { timeoutMs: number }): Promise<DownloadResult>;
  /**
   * True when every byte of `path` is on this device. Never waits for a peer. Throws a timeout (see
   * `isTimeout`) when that could not be found out in time. False does not mean "not here": a file that is whole
   * reads as false while a part of its drive's index can still be on its way. Ask `wholeHere` where that matters.
   */
  has(path: string): Promise<boolean>;
  /**
   * Whether the whole file is on this device. Ask this, not `has`, before a photo's bytes are deleted, its note is
   * taken back, or anybody is told that it is here or gone. It goes by the newest version of the drive that can be
   * read here for `path`, so it stays right while newer parts of the index are on their way. Never waits for a
   * peer, never throws.
   */
  wholeHere(path: string, options: WholeHereOptions): Promise<WholeHere>;
  /**
   * How many bytes of `path` are on this device, counted in whole stored blocks; 0 when there is no such
   * file or its entry is not here. Never waits for a peer. Throws a timeout, as `has` does, when that could not
   * be found out in time.
   */
  bytesHere(path: string): Promise<number>;
  /**
   * Opens part of a file once its first bytes are on this device, never holding the whole file.
   * The stream gives an error when a later part takes longer than `timeoutMs`.
   * It counts as a read under way until it ends or is destroyed.
   * When the newest version cannot be looked up, the newest entry of the file on this device is read.
   * `patient`, for a picture a page loads: reads the version the last `list` read, `timeoutMs` ends
   * only the wait for the first bytes, and it never counts as under way.
   */
  readRange(path: string, opts: ReadRangeOptions): Promise<RangeRead>;
  /**
   * Writes a file piece by piece, never holding the whole file. Other writes of file bytes to
   * this drive wait until `end` or `abort`, so open it only when the bytes are at hand.
   */
  writeStream(path: string, opts?: { metadata?: Record<string, unknown> }): DriveWriter;
  /** Copies a file with its metadata onto `to`, piece by piece. `timeoutMs`: the longest wait for a next part. */
  copyTo(path: string, to: Drive, opts: { timeoutMs: number }): Promise<CopyResult>;
  put(
    path: string,
    bytes: Uint8Array,
    opts?: { metadata?: Record<string, unknown> },
  ): Promise<void>;
  del(path: string): Promise<void>;
  /** Deletes this device's copy of the file's bytes; the entry stays, and a later read fetches the bytes from a peer again. */
  clear(path: string): Promise<void>;
  /**
   * As `clear`, once no read of `path` is under way on this device; new reads of it wait until it is done.
   * Downloads of `path` are stopped (they answer "timedOut"); a stream from `readRange` or `createReadStream`
   * counts as a read until it closes, a `patient` one too. "busy": a read went on for `timeoutMs`, and nothing
   * was cleared. "cleared" also when the file was not here. Works on any drive, `openAt` copies too: the bytes
   * go from this device, not from one copy. Throws `StoreLockedError`, and a timeout when the entry could not be
   * read or is not on this device: then nothing was cleared.
   *
   * A phone that was sent part of the file in the last 10 s and does not have all of it is disconnected after
   * the clear, and connects again by itself: it counts what it asked for in vain, and after a few such clears
   * it would ask for nothing more of this drive on that connection. So ask `sentWithin(path, 10_000)` first and leave the file for later when that is true; call
   * this without asking only when the file must go now.
   */
  clearWhenIdle(path: string, opts: { timeoutMs: number }): Promise<"cleared" | "busy">;
  /**
   * True when a block of `path` was sent to a peer in the last `ms`, so clearing it now could cut that
   * peer off. Never waits for a peer; false for a file that is not here. Remembers one minute: `ms` is at most
   * 60 000. Throws a timeout when the entry could not be read in time or is not on this device.
   */
  sentWithin(path: string, ms: number): Promise<boolean>;
  /**
   * Whether a phone connected now says it has all of `path`; fetches nothing. "yes" and "no" come
   * within one answer of the phones, at most `timeoutMs`. "unknown": the file's entry is not on this device, or a
   * phone that has the drive did not say in time what it has. "no" with nobody connected.
   */
  heldByPeer(path: string, opts: { timeoutMs: number }): Promise<HeldByPeer>;
  /**
   * Keeps this device's copy of `path` and of the drive's file index, now and as the drive
   * grows, so this device can serve `path` while the owner is away; deletes this device's
   * copy of every other file's bytes, also of files a later version deleted. Entries stay.
   * When `path` is the drive's only file and the drive's last write put it, also deletes this
   * device's copy of every older version of the file index, so no older version can be read
   * from or served by this device (`olderVersionsCleared`); a device keeping someone else's
   * drive re-checks this each time the drive grows. Safe to run again, as after a restart.
   * An error value when `path` or its bytes are not on this device, or a timeout (see `isTimeout`)
   * when that could not be found out in time: then the copy may be here and must stay. `openAt` copies throw.
   */
  keepOnly(path: string): Promise<OpenResult<{ olderVersionsCleared: boolean }>>;
  /**
   * Deletes this device's copy of the bytes of every file the drive's latest version on this
   * device no longer has (deleted or overwritten); bytes of files that version has are kept.
   * Returns every path the latest version has. Waits up to `timeoutMs` for missing parts of the
   * file index; an error value, clearing nothing, when the index cannot be read in time, when
   * the drive is empty here (never synced), when this device writes the drive, or on an
   * `openAt` copy. Safe to run again. `keepsAll` can stop it: see `ClearDeletedOptions`.
   */
  clearDeleted(opts: ClearDeletedOptions): Promise<OpenResult<ClearedDeleted>>;
  /**
   * Deletes this device's copy of the bytes of every version of the photos `ids` name
   * (`/photos/<id>.` or `/photos/<id>/`, and the same under `/thumbs`), except bytes a live entry
   * of another id uses. When part of the drive's index is on no phone that answers it clears what
   * it can find, and the next call looks for the rest. Returns bytes cleared.
   */
  clearEveryVersion(
    ids: readonly string[],
    opts: { timeoutMs: number },
  ): Promise<OpenResult<{ cleared: number }>>;
  /**
   * The files in `dir` that were deleted after `version`, oldest first, also those that were added after it.
   * Some of them can be there again. What is on no phone that answers is left out.
   */
  deletedSince(version: number, opts: DeletedSinceOptions): Promise<DeletedEntry[]>;
  /**
   * `wait: false` throws for an entry whose block is not on this device instead of waiting for a peer.
   * With `older` it then lists the newest version whose list is all on this device, if there is one.
   */
  list(dir: string, opts?: ListOptions): AsyncIterable<DriveEntry>;
  /**
   * Fetches the parts of the file index that peers have and this device lacks, up to the length
   * known now, or the version of an `openAt` copy. "nothing": none were missing. "fetched": all arrived.
   * "timedOut": not all came within `timeoutMs`; what came is kept.
   * With `onMore`, called for each part that came, the time starts again at each. When it answers
   * false the fetch ends, as if the time were over.
   */
  fetchIndex(opts: {
    timeoutMs: number;
    onMore?: () => boolean;
  }): Promise<"nothing" | "fetched" | "timedOut">;
  createReadStream(path: string): ByteStream;
  /**
   * Fires on a local write, on a replicated append, and when a part that a read lacked can be here now. An `openAt`
   * copy has only the last. Returns an unsubscribe.
   */
  onChange(cb: () => void): () => void;
  stats(): { length: number; peers: number };
  /** The drive's version now: the length of its file index. */
  version(): number;
  /** The version the newest copy of this file came with, by the file index on this device; undefined when it has none. */
  writtenAt(path: string): Promise<number | undefined>;
  /** Asks peers for newer data. Resolves quietly when there is none or nobody to ask. */
  update(): Promise<void>;
  /**
   * Waits until this phone told what it has of the drive, and takes the newest version it has. False when that
   * took longer than `timeoutMs`: a newer version can then be there without anybody here knowing.
   */
  updateFrom(peerKey: string, options: { timeoutMs: number }): Promise<boolean>;
};

export type OpenResult<T> = [Error, null] | [null, T];

/** An ed25519 signature by the identity drive's key pair. Both hex. `publicKey` is not the drive key. */
export type IdentitySignature = { publicKey: string; signature: string };
/** A claim that the identity drive `identityKey` signed `message`. All hex except `message`. */
export type IdentityProof = IdentitySignature & { identityKey: string; message: Uint8Array };

export interface PurgeOptions {
  albumKey?: Uint8Array;
}

/** A drive on this device's disk. */
export interface StoredDrive {
  key: string;
  /** This device writes it. Once its copy is deleted it must never be written again: others hold the old one. */
  isOwn: boolean;
}

/** A block of a photo or video file that arrived from another phone. `bytes` is the stored size of the block. */
export type FileBytes = {
  driveKey: string;
  bytes: number;
};

/** A block of a photo or video file that was sent to another phone. `peerKey` is the key of the connection. */
export interface SentBlock {
  driveKey: string;
  peerKey: string;
  bytes: number;
}

export type DriveStore = {
  ready(): Promise<void>;
  /**
   * Keyless (identity) drive, or the drive of a namespace such as `folder/<id>` or `member/<shareKey>`.
   * `albumKey` (32 bytes) encrypts every block of the drive; a second open of the same drive with a different
   * album key (or with none) throws.
   */
  openOwn(namespace?: string, options?: { albumKey?: Uint8Array }): Promise<Drive>;
  /** The key of this phone's own drive in `namespace`, the same `openOwn(namespace)` gives, without opening the drive or writing to it. */
  keyOf(namespace: string): Promise<string>;
  /** Signs `message` with the identity drive's key pair (the drive `openOwn()` returns). An error value when the store is closed or the drive has no secret key. */
  signAsIdentity(message: Uint8Array): Promise<OpenResult<IdentitySignature>>;
  /** This phone's public key for messages sealed to it (x25519, 64 hex). Derived from the identity key pair: the same after a restart. An error value when the store is closed or the identity drive has no secret key. */
  boxPublicKey(): Promise<OpenResult<string>>;
  /** Seals `message` so only the phone whose `boxPublicKey()` is `boxPublicKey` can open it. Hex. An error value for a key that is not 64 hex. Never throws. */
  sealFor(boxPublicKey: string, message: Uint8Array): OpenResult<string>;
  /** Opens a message sealed to this phone. An error value when it is malformed, sealed to another phone, or the store is closed. Never throws. */
  openSealed(sealed: string): Promise<OpenResult<Uint8Array>>;
  /** This phone's post-quantum public key for album keys (X-Wing, 1216 bytes as 2432 hex). Derived from the identity key pair: the same after a restart. An error value when the store is closed or the identity drive has no secret key. */
  xwingPublicKey(): Promise<OpenResult<string>>;
  /** Seals `plain` so only the phone whose `xwingPublicKey()` is `publicKey` can open it, and only with the same `associatedData`. Hex out. An error value for a key that is not 2432 hex. Never throws. */
  xwingSealFor(
    publicKey: string,
    options: { plain: Uint8Array; associatedData: Uint8Array },
  ): OpenResult<string>;
  /** Opens bytes sealed to this phone with `associatedData`. An error value when malformed, sealed to another phone or with other data, or the store is closed. Never throws. */
  xwingOpen(
    sealed: string,
    options: { associatedData: Uint8Array },
  ): Promise<OpenResult<Uint8Array>>;
  /** True when `signature` is `publicKey`'s signature over `message` and `publicKey` is the signer of the drive whose key is `identityKey`. False, never a throw, for malformed hex. */
  verifyIdentity(proof: IdentityProof): boolean;
  /**
   * Opens a drive by key; an error value when it is not ready within `timeoutMs`.
   * An unserved remote key opens empty (hyperdrive 13.3.3) rather than giving an error.
   * `albumKey` (32 bytes) is the drive's encryption key: its blocks are stored and replicated as ciphertext,
   * and only a phone opened with the key reads them. An error value when the drive is already open with another key.
   */
  open(
    key: string,
    options: { timeoutMs: number; albumKey?: Uint8Array },
  ): Promise<OpenResult<Drive>>;
  /** A fresh random 32-byte album key (`key`, 64 lowercase hex) and its id (`id`, 16 lowercase hex: the first 8 bytes of unkeyed BLAKE2b-256 over the bytes of "justus-albumkey-id/v1" followed by the key). Never throws. */
  newAlbumKey(): OpenResult<{ id: string; key: string }>;
  /**
   * A read-only copy of the drive with this key as it was at `version`. Its `put`, `del` and
   * `clear` throw. Waits up to `timeoutMs` for the copy to reach that version; an error value when
   * it does not. Release it like any other drive; releasing it never closes the live drive.
   * When part of that version is on no phone that answers, reads go through the newest one before it that is here.
   * A `list` does so only with `older`.
   */
  openAt(
    key: string,
    version: number,
    options: { timeoutMs: number; albumKey?: Uint8Array },
  ): Promise<OpenResult<Drive>>;
  /** The topic a drive with this key is served on. Known before the drive opens, so a caller can join it first. */
  discoveryKeyOf(key: string): string;
  /** The key of the drive a core (64 hex discovery key) belongs to, its index or its files, for every drive opened in this run, also after it closed, and for every files' core that was on the disk at the start together with its drive. Undefined for any other core. */
  driveOfCore(discoveryKey: string): string | undefined;
  /** The drives on this device that open with `albumKey`, also ones not open now. Reads this disk only. */
  drivesUnder(albumKey: Uint8Array): Promise<StoredDrive[]>;
  /** Calls `listener` each time `driveOfCore` learns a core of a drive, before that core opens. For an own drive the core can be open already: ask again then for what was refused. `isMoved`: the core passed for a drive of its own until now, so what was given of it must stop at once. Returns a stop function. */
  onDrivePlaced(listener: (driveKey: string, options: { isMoved: boolean }) => void): () => void;
  /** Deletes this device's copy of the drive with this key and closes every handle to it. Other devices' copies are untouched; opening the key again starts empty and fills from peers. A drive of an encrypted album that is not open needs `albumKey`: without it the files cannot be found, and stay on the disk. */
  purge(key: string, options?: PurgeOptions): Promise<void>;
  /** Drops one reference; the drive really closes at zero. */
  release(drive: Drive): Promise<void>;
  /**
   * Gives the disk back what cleared files took: call it once, after everything was cleared. One pass that copies
   * no file, then up to four that do while the store takes over 110% of what it keeps, each only with that much
   * and 64 MB free. "owed": something is still to come back; call again at the next start. A second call while
   * one runs waits and runs after it.
   * Throws `StoreLockedError` when a pass failed and left the store locked. `put`, `del`, `clear`, `clearWhenIdle`
   * and what a `writeStream` writes reject with it too, until the store takes a write again.
   */
  giveSpaceBack(): Promise<"given" | "owed">;
  /** Whether the store is locked, as `StoreLockedError` says. Tries a write first when it was. */
  isLocked(): Promise<boolean>;
  close(): Promise<void>;
};
