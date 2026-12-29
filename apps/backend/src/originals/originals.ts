import {
  type AddOriginalArgs,
  inspectPhoto,
  type OriginalChange,
  type OriginalState,
} from "@justus/core";
import { COPY_STALL_MS, REFETCH_STALL_MS } from "../drive-copy.ts";
import type { StreamedMedia } from "../lazy-media.ts";
import { errText, type P2pLog } from "../p2p-log.ts";
import type { Drive } from "../ports/drive-store.ts";
import type { Files } from "../ports/files.ts";
import { addOriginal, type AddOriginalResult, type ListedOriginal } from "./add-original.ts";
import { type ClearedRef, type ClearingList, createClearedList } from "./cleared-list.ts";
import { readerOfDrive, readerOfFile } from "./read-bytes.ts";
import { hashFile, type HashFileDeps, hashStored } from "./hash-file.ts";
import {
  createOriginalOpener,
  type OpenOptions,
  type OriginalOpener,
  type OriginalRef,
} from "./open-original.ts";

/** Whether a phone connected now has an original. "maybe": one did not say yet what it has. */
export type ConnectedHolder = "yes" | "maybe" | "no";

/** An original as the album lists it now. */
export interface AlbumOriginal extends OriginalRef {
  sha256?: string;
  takenAt?: string;
  addedAt: number;
  isMine: boolean;
}

/** What the photo store does for the originals of all albums. */
export interface OriginalsPort {
  fs: Files;
  /** Resolved path of the folder originals are staged in. */
  stagingFolder: string;
  /** Resolved path of the folder where files shared from other apps wait. */
  sharedInFolder: string;
  /** Full path of `cleared.json`. */
  clearedFile: string;
  createHash: HashFileDeps["createHash"];
  freeBytes(): number;
  newId(): string;
  /** Strictly increasing for the adds of this phone. */
  nextAddedAt(): number;
  /** The originals of an open album, without deleted ones and those of blocked people. */
  listedIn(folderId: string): Promise<AlbumOriginal[]>;
  connectedHolder(photo: ClearedRef): ConnectedHolder;
  /** Called when a phone comes or goes, or says it holds other photos than before. */
  onHoldersChanged(listener: () => void): () => void;
  /** Writes this phone's note that it has the whole original. */
  noteHeld(photo: ClearedRef): Promise<void>;
  /** Deletes an own photo; the caller of `add` has the album's lock. */
  deleteOwn(photo: ClearedRef): Promise<void>;
  tell(folderId: string, change: OriginalChange): void;
  log: P2pLog;
}

export interface OwnAlbumDrive {
  /** This phone's own drive in the album. */
  drive: Drive;
}

export interface StateOptions {
  isHere: boolean;
}

export interface Originals {
  opener: OriginalOpener;
  cleared: ClearingList;
  /** Stores one staged file in an Originals album. Call it in the album's turn. */
  add(args: AddOriginalArgs, album: OwnAlbumDrive): Promise<AddOriginalResult>;
  /** The original for the page, fetched first when it is not here. Rejects when there is nothing to show; the page was told why. */
  open(photo: OriginalRef, options: OpenOptions): Promise<StreamedMedia>;
  /** Why the page cannot load the original now, or undefined. */
  stateOf(photo: OriginalRef, options: StateOptions): OriginalState | undefined;
  /** Whether a fetched original counts as held: it is what its record says, or of a kind or size that is only passed on. */
  isGood(photo: OriginalRef): Promise<boolean>;
}

interface ListedAsOptions {
  sha256: string;
}

/** The file is here, so checking it takes no longer than this. */
const CHECK_MS = 30_000;
/** Connected phones say at once which parts of a file they have. */
const HOLDER_ANSWER_MS = 2_000;
const LOOK_AGAIN_MS = 100;
/** A phone's note that it has a new photo can arrive after the photo. The page is not told in between that nobody has it. */
const NOTE_ARRIVES_MS = 2_000;

export function refOf(photo: OriginalRef): ClearedRef {
  return { folderId: photo.folderId, driveKey: photo.drive.key, id: photo.id };
}

/** Puts the parts for originals together for the photo store. */
export function createOriginals(port: OriginalsPort): Originals {
  const { fs, log } = port;
  const cleared = createClearedList({ fs, file: port.clearedFile });
  const opener = createOriginalOpener({
    inspect: ({ drive, path, facts }) =>
      inspectPhoto(readerOfDrive(drive, { path }), { size: facts.bytes }),
    waitMs: COPY_STALL_MS,
  });
  /** What the page was told about each original that is on its way, by photo. */
  const waiting = new Map<string, OriginalState>();

  /** Tells the page where the original stands until the returned function is called. */
  function followFetch(photo: OriginalRef): () => void {
    const key = keyOf(photo);
    let settling: ReturnType<typeof setTimeout> | undefined;
    function currentState(): OriginalState {
      return port.connectedHolder(refOf(photo)) === "no" ? "nobodyHasIt" : "fetching";
    }
    function tell(): void {
      const state = currentState();
      if (waiting.get(key) === state) return;
      waiting.set(key, state);
      port.tell(photo.folderId, { id: photo.id, state });
    }
    function follow(): void {
      if (currentState() === "nobodyHasIt") {
        settling ??= setTimeout(tell, NOTE_ARRIVES_MS);
        return;
      }
      clearTimeout(settling);
      settling = undefined;
      tell();
    }
    follow();
    const stop = port.onHoldersChanged(follow);
    return () => {
      stop();
      clearTimeout(settling);
      waiting.delete(key);
    };
  }

  async function open(photo: OriginalRef, options: OpenOptions): Promise<StreamedMedia> {
    const { folderId, id } = photo;
    const isHere = await photo.drive.has(photo.path);
    const stopFollowing = isHere ? undefined : followFetch(photo);
    const opened = await opener.open(photo, options).finally(stopFollowing);
    if (opened.kind === "cannotOpen") {
      port.tell(folderId, { id, state: "cannotOpen" });
    }
    if (opened.kind !== "open") throw new Error(`the original is ${opened.kind}`);
    if (!isHere) {
      port.tell(folderId, { id });
    }
    void port.noteHeld(refOf(photo)).catch((thrown: unknown) => {
      log("error", { where: "original.noteHeld", err: errText(thrown) });
    });
    const { size, stream } = opened;
    return { size, stream };
  }

  async function listedAs(folderId: string, options: ListedAsOptions): Promise<ListedOriginal[]> {
    const { sha256 } = options;
    const all = await port.listedIn(folderId);
    const same = all.filter((photo) => photo.sha256 === sha256 && !opener.isRefused(photo));
    const mineFirst = same.toSorted((a, b) => Number(b.isMine) - Number(a.isMine));
    return Promise.all(
      mineFirst.map(async (photo) => {
        const { addedAt, isMine, drive, path, facts } = photo;
        const ref = refOf(photo);
        const whole = await drive.wholeHere(path, { bytes: facts.bytes });
        return { ...ref, addedAt, isMine, isHere: whole === "here" && !cleared.has(ref) };
      }),
    );
  }

  async function findListed(ref: ClearedRef): Promise<AlbumOriginal | undefined> {
    const all = await port.listedIn(ref.folderId);
    return all.find(({ id, drive }) => id === ref.id && drive.key === ref.driveKey);
  }

  async function hashListed(ref: ClearedRef): Promise<string> {
    const photo = await findListed(ref);
    if (photo === undefined) throw new Error("the photo is not in the album");
    const { drive, path } = photo;
    return hashStored(drive, { path, createHash: port.createHash });
  }

  /**
   * Its note says so, and the phones do not say that the bytes are gone: a note can be left over. A phone that
   * says it has the bytes gets a moment for its note to be read here: right after a photo arrived it was not.
   */
  async function isHeldByConnected(ref: ClearedRef): Promise<boolean> {
    const photo = await findListed(ref);
    if (photo === undefined) return false;
    const { drive, path } = photo;
    const said = await drive.heldByPeer?.(path, { timeoutMs: HOLDER_ANSWER_MS });
    if (said === "no") return false;
    const until = Date.now() + (said === "yes" ? HOLDER_ANSWER_MS : 0);
    while (port.connectedHolder(ref) !== "yes") {
      if (Date.now() >= until) return false;
      await new Promise((resolve) => setTimeout(resolve, LOOK_AGAIN_MS));
    }
    return true;
  }

  /** Ends with the photo here and noted, or rejects: it stopped arriving, or it is being cleared. */
  async function fetchAgain(ref: ClearedRef): Promise<void> {
    if (cleared.has(ref)) throw new Error("the photo is being cleared");
    const photo = await findListed(ref);
    if (photo === undefined) throw new Error("the photo is not in the album");
    const fetched = await photo.drive.download(photo.path, { timeoutMs: REFETCH_STALL_MS });
    if (fetched !== "here") throw new Error(`the photo is ${fetched}`);
    await port.noteHeld(ref);
  }

  return {
    opener,
    cleared,
    open,
    add({ path, folderId, name, thumb, takenAt }, { drive }) {
      const file = { path, name: name ?? path.slice(path.lastIndexOf("/") + 1), thumb, takenAt };
      return addOriginal(file, {
        folderId,
        drive,
        fs,
        stagingFolder: port.stagingFolder,
        sharedInFolder: port.sharedInFolder,
        cleared,
        inspect: (picked) =>
          inspectPhoto(readerOfFile(fs, { path: picked }), { size: fs.statSync(picked).size }),
        hashFile: (picked) => hashFile(picked, { fs, createHash: port.createHash }),
        hashListed,
        freeBytes: port.freeBytes,
        listedAs: (sha256) => listedAs(folderId, { sha256 }),
        isHeldByConnected,
        fetchAgain,
        deleteEntry: port.deleteOwn,
        newId: port.newId,
        now: port.nextAddedAt,
        log,
      });
    },
    stateOf(photo, { isHere }) {
      if (!opener.isShowable(photo)) return "cannotOpen";
      if (isHere) return undefined;
      const isNowhere = port.connectedHolder(refOf(photo)) === "no";
      return waiting.get(keyOf(photo)) ?? (isNowhere ? "nobodyHasIt" : undefined);
    },
    async isGood(photo) {
      const deadline = Date.now() + CHECK_MS;
      const opened = await opener.open(photo, { isWanted: () => Date.now() < deadline });
      return opened.kind === "open" || (opened.kind === "cannotOpen" && !opener.isRefused(photo));
    },
  };
}

function keyOf(photo: OriginalRef): string {
  return `${photo.drive.key}:${photo.path}`;
}
