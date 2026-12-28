import type {
  ClearProgress,
  ClearRequest,
  ClearResult,
  EmptyResult,
  HolderMark,
} from "@justus/core";
import type { Clock } from "@mantaq/core";
import { errText, type P2pLog } from "../p2p-log.ts";
import type { WholeHere } from "../ports/drive-store.ts";
import {
  type AskablePhone,
  clearPhotos,
  type CopiesPort,
  emptyAndGiveBack,
  type EmptyOptions,
  finishClears,
  type StoredCopy,
} from "./clear-photos.ts";
import type { ClearedRef, ClearingList } from "./cleared-list.ts";
import type { AskedPhoto, HoldAnswer, HoldAsk } from "./hold-messages.ts";
import { createHourlyLimit } from "./hourly-limit.ts";
import type { OriginalRef } from "./open-original.ts";
import { createRealClock } from "./real-clock.ts";
import type { NotedPhoto, SaidYes } from "./said-yes.ts";

export interface WriteNoteOptions {
  isCleared(): boolean;
}

/** An Originals album that is open on this phone. */
export interface HoldingAlbum {
  folderId: string;
  /** The discovery key of the album's key, as an ask names it. */
  album: string;
  /** The key of this phone's own drive in the album. */
  selfKey: string;
  /** The photos this phone's own notes say it has; undefined until they were read. */
  notes(): ReadonlySet<string> | undefined;
  /** Reads them unless they were, also when an earlier read failed. */
  readNotes(): Promise<void>;
  /** Writes no note, or takes it back, when `isCleared` says so before or after the write. Rejects when it fails. */
  writeNote(id: string, options: WriteNoteOptions): Promise<void>;
  /** Rejects when it fails: other phones may still count on this one then. */
  withdrawNote(id: string): Promise<void>;
  stopServing(photo: OriginalRef): void;
  /**
   * The photo is read from a drive its owner has replaced. Phones drop such a drive, and its photos with it, so a
   * copy there counts for nobody.
   */
  isOnEarlierDrive(photo: OriginalRef): boolean;
  /** The connected phones of people who proved who they are and are in the album now. None once this phone is out. */
  phones(): AskablePhone[];
  /** Has connected phones prove whose they are, as far as that takes a few seconds. */
  provePhones(): Promise<void>;
  /** Who else has each original on this phone, by photo id. */
  marks(): Promise<ReadonlyMap<string, HolderMark>>;
  /** Whether this phone's notes name a photo that is not in `listed` and may be on a drive that could not be read. */
  lacksPhotos(listed: ReadonlySet<string>): Promise<boolean>;
}

export interface HoldingPort {
  cleared: ClearingList;
  saidYes: SaidYes;
  /** Undefined for an album that is not open here, or holds no originals. */
  album(folderId: string): HoldingAlbum | undefined;
  albums(): HoldingAlbum[];
  /** The originals an open album lists now. */
  listedIn(folderId: string): Promise<readonly OriginalRef[]>;
  /** Whether a photo that is whole here is what its record says. Rejects when it could not be read. */
  isGood(photo: OriginalRef): Promise<boolean>;
  /** Of the drive with that key, as an ask names it. */
  discoveryKeyOf(driveKey: string): string;
  /** Never the same twice, also after a restart. */
  newAskId(): string;
  /** False when it did not go out. */
  send(conn: number, message: HoldAsk | HoldAnswer): boolean;
  /** As `DriveStore.giveSpaceBack`. */
  giveSpaceBack(): Promise<"given" | "owed">;
  onProgress(progress: ClearProgress): void;
  /** Who has the photos of the album is different now. */
  onChanged(folderId: string): void;
  log: P2pLog;
  /** Real time unless given. */
  clock?: Clock;
}

export interface HoldMessageFrom {
  conn: number;
  /** Proven. */
  identity: string;
}

export interface ListedAlbum {
  folderId: string;
  /** Every original the album shows now. */
  photos: readonly OriginalRef[];
}

/** Which originals this phone has and says it has, and how they are cleared. */
export interface Holding {
  listed(album: ListedAlbum): void;
  /**
   * Makes this phone's notes true to its bytes, both ways, after what an earlier run left of a clear is settled.
   * Looks at each photo once; one that could not be looked at is tried again the next time. Never rejects.
   */
  checkNotes(folderId: string): Promise<void>;
  isCleared(photo: ClearedRef): boolean;
  /** A photo with that id is on the cleared list, so no note is written for it. */
  isNoteRefused(photo: NotedPhoto): boolean;
  /** Somebody opens the photo, so it may be fetched again. False while it is being cleared. */
  takeOffList(photo: ClearedRef): boolean;
  received(message: HoldAsk | HoldAnswer, options: HoldMessageFrom): Promise<void>;
  /**
   * This phone is about to leave the album: from now on no ask is answered with a yes, also one that is being
   * answered. Resolves with how many photos of others may be on no other phone, or "unknown" when that could not
   * be told within `LEAVE_LOOK_MS`. Never rejects.
   */
  startLeaving(folderId: string): Promise<number | "unknown">;
  /** The album was not left after all, or it was: either way asks are answered again. */
  endLeaving(folderId: string): void;
  clear(request: ClearRequest): Promise<ClearResult>;
  clearing(): ClearProgress | undefined;
  /** Deletes files that no photo needs, and gives their space back. */
  emptyAndGiveBack(options: EmptyOptions): Promise<EmptyResult>;
  /** Tries again to give back the space of an earlier clear, if any is owed. Call it once, at the start. */
  start(): void;
}

/** The longest somebody who leaves waits to hear which photos may be on no other phone. */
export const LEAVE_LOOK_MS = 10_000;

/** So many asks of one person are looked at in an hour. Each names up to 200 photos, so a phone can clear 120,000. */
export const MAX_ASKS_AN_HOUR = 600;

const NOTHING: ClearResult = { cleared: 0, freedBytes: 0, kept: [] };

function refOf(photo: OriginalRef): ClearedRef {
  return { folderId: photo.folderId, driveKey: photo.drive.key, id: photo.id };
}

function wholeHere({ drive, path, facts }: OriginalRef): Promise<WholeHere> {
  return drive.wholeHere(path, { bytes: facts.bytes });
}

/** Whether a note agrees with the bytes. "later": that could not be told, and the note was left as it is. */
type NoteCheck = "true" | "changed" | "later";

function keyOf(ref: ClearedRef): string {
  return `${ref.folderId}/${ref.driveKey}/${ref.id}`;
}

function checkKeyOf(album: HoldingAlbum, ref: ClearedRef): string {
  return `${album.selfKey}/${keyOf(ref)}`;
}

/** Puts holding and clearing originals together for the photo store. */
export function createHolding(port: HoldingPort): Holding {
  const { cleared, log, saidYes, clock = createRealClock() } = port;
  /** What each album listed last. */
  const lists = new Map<string, readonly OriginalRef[]>();
  /** The photos whose note was compared with their bytes in this run, by `checkKeyOf`. */
  const checked = new Set<string>();
  /** What an earlier run left of a clear, and this run has looked at. */
  const settled = new Set<string>();
  const settling = new Map<string, Promise<void>>();
  const answerListeners = new Set<(answer: HoldAnswer, conn: number) => void>();
  const askLimit = createHourlyLimit({ max: MAX_ASKS_AN_HOUR, now: () => clock.now() });
  const answering = new Set<number>();
  /** The newest ask of a phone that is still being answered. */
  const nextAsks = new Map<number, HoldAsk>();
  const leaving = new Set<string>();
  let progress: ClearProgress | undefined;
  let lastClear: Promise<unknown> = Promise.resolve();
  let cleanup: Promise<void> | undefined;
  let cleanupsAsked = 0;

  function logError(where: string): (thrown: unknown) => void {
    return (thrown) => log("error", { where, err: errText(thrown) });
  }

  async function list(folderId: string): Promise<readonly OriginalRef[]> {
    const photos = await port.listedIn(folderId);
    lists.set(folderId, photos);
    return photos;
  }

  function withId(named: NotedPhoto): OriginalRef[] {
    return (lists.get(named.folderId) ?? []).filter((photo) => photo.id === named.id);
  }

  function find(ref: ClearedRef): OriginalRef | undefined {
    return withId(ref).find((photo) => photo.drive.key === ref.driveKey);
  }

  function copyOf(ref: ClearedRef): StoredCopy | undefined {
    const isOpen = port.album(ref.folderId) !== undefined;
    const photo = isOpen ? find(ref) : undefined;
    return photo && { drive: photo.drive, path: photo.path, bytes: photo.facts.bytes };
  }

  /** The one original an ask can mean. A note names only an id, so two photos with one id are never cleared, nor confirmed. */
  function findAskable(named: NotedPhoto): OriginalRef | undefined {
    const [photo, ...others] = withId(named);
    if (photo === undefined || others.length > 0) return undefined;
    const album = port.album(named.folderId);
    return album === undefined || album.isOnEarlierDrive(photo) ? undefined : photo;
  }

  function albumOf(ref: ClearedRef): HoldingAlbum {
    const album = port.album(ref.folderId);
    if (album === undefined) throw new Error("the album is not open");
    return album;
  }

  const copies: Omit<CopiesPort, "giveSpaceBack"> = {
    cleared,
    fileOf: copyOf,
    async withdrawNote(ref) {
      await albumOf(ref).withdrawNote(ref.id);
    },
    async putNoteBack(ref) {
      await albumOf(ref).writeNote(ref.id, { isCleared: () => false });
    },
    stopUsing(ref) {
      const photo = find(ref);
      if (photo) albumOf(ref).stopServing(photo);
    },
  };

  async function cleanUp(): Promise<void> {
    let asked = 0;
    let end: "given" | "owed" = "given";
    while (end === "given" && asked !== cleanupsAsked) {
      // More may be cleared while it runs, and that space is given back in another go.
      asked = cleanupsAsked;
      end = await port.giveSpaceBack();
    }
    cleanup = end === "given" ? undefined : cleanup;
    if (end === "given" && progress === undefined) cleared.setCleanupOwed(false);
  }

  /** Nothing at the start waits for it: it can take minutes. Not tried again in a run in which it did not work. */
  function cleanUpLater(): Promise<"owed"> {
    cleanupsAsked++;
    cleanup ??= cleanUp().catch(logError("holding.cleanUp"));
    return Promise.resolve("owed");
  }

  function cleanUpNow(): Promise<"given" | "owed"> {
    cleanupsAsked++;
    return port.giveSpaceBack();
  }

  /** Settles the photos of the album an earlier run left on the list, as soon as the album lists them. */
  function settle(folderId: string): Promise<void> {
    const before = settling.get(folderId) ?? Promise.resolve();
    const due = cleared
      .owed()
      .filter((ref) => ref.folderId === folderId && !settled.has(keyOf(ref)) && copyOf(ref));
    if (due.length === 0) return before;
    for (const ref of due) settled.add(keyOf(ref));
    async function finish(): Promise<void> {
      const undecided = await finishClears(due, { ...copies, giveSpaceBack: cleanUpLater });
      for (const ref of undecided) settled.delete(keyOf(ref));
      // Being told lists the album again, which tries the undecided ones again: at once, over and over.
      if (undecided.length < due.length) port.onChanged(folderId);
    }
    const job = before.then(finish).catch(logError("holding.settle"));
    settling.set(folderId, job);
    return job;
  }

  async function checkNote(album: HoldingAlbum, photo: OriginalRef): Promise<NoteCheck> {
    const { id, drive } = photo;
    function isCleared(): boolean {
      return cleared.has(refOf(photo));
    }
    const isNoted = album.notes()?.has(id) === true;
    const whole = await wholeHere(photo);
    if (whole === "unknown") return "later";
    if ((whole === "here") === isNoted) return "true";
    if (whole === "here") {
      const isMine = drive.key === album.selfKey;
      if (isCleared() || !(isMine || (await port.isGood(photo)))) return "true";
      await album.writeNote(id, { isCleared });
      return "changed";
    }
    await album.withdrawNote(id);
    // It may have arrived meanwhile, and then found its old note.
    if ((await wholeHere(photo)) === "here") await album.writeNote(id, { isCleared });
    return "changed";
  }

  async function checkNotes(folderId: string): Promise<void> {
    await settle(folderId);
    const album = port.album(folderId);
    if (album?.notes() === undefined) return;
    let isChanged = false;
    for (const photo of lists.get(folderId) ?? []) {
      // After a move the notes are on another drive.
      const key = checkKeyOf(album, refOf(photo));
      const isDue = !checked.has(key) && !cleared.has(refOf(photo));
      if (!isDue || withId(photo).length > 1) continue;
      checked.add(key);
      try {
        const end = await checkNote(album, photo);
        if (end === "changed") isChanged = true;
        if (end === "later") checked.delete(key);
      } catch (thrown: unknown) {
        checked.delete(key);
        logError("holding.checkNote")(thrown);
      }
    }
    if (isChanged) port.onChanged(folderId);
  }

  /** The photo when this phone says it has it, by its note, from the drive that was asked for, and is not clearing it. */
  function findNoted(folderId: string, named: AskedPhoto): OriginalRef | undefined {
    const { drive, id } = named;
    const photo = findAskable({ folderId, id });
    if (photo === undefined || cleared.has(refOf(photo))) return undefined;
    if (port.discoveryKeyOf(photo.drive.key) !== drive) return undefined;
    const isNoted = port.album(folderId)?.notes()?.has(id) === true;
    return isNoted ? photo : undefined;
  }

  async function isNotedHere(folderId: string, named: AskedPhoto): Promise<boolean> {
    const photo = findNoted(folderId, named);
    return photo !== undefined && (await wholeHere(photo)) === "here";
  }

  /** Somebody who is not in the album gets no answer, so learns nothing. */
  async function answer(ask: HoldAsk, options: HoldMessageFrom): Promise<void> {
    const { conn, identity } = options;
    const asked = port.albums().find((open) => open.album === ask.album);
    if (asked === undefined) return;
    const { folderId } = asked;
    function isAskerInAlbum(): boolean {
      const phones = port.album(folderId)?.phones() ?? [];
      return phones.some((phone) => phone.conn === conn && phone.identity === identity);
    }
    if (!isAskerInAlbum()) return;
    if (!askLimit.take(identity)) {
      port.send(conn, { kind: "holdAnswer", album: ask.album, ask: ask.ask, photos: [] });
      return;
    }
    if (!lists.has(folderId)) await list(folderId);
    const held: AskedPhoto[] = [];
    for (const named of ask.photos) {
      // One that could not be looked at is left out.
      if (await isNotedHere(folderId, named).catch(() => false)) held.push(named);
    }
    if (!isAskerInAlbum()) return;
    // A clear may have begun here while the photos were looked at.
    const isLeaving = leaving.has(folderId);
    const noted = held.filter((named) => findNoted(folderId, named) !== undefined);
    const isYes = !isLeaving && isYesSaved(noted.map(({ id }) => ({ folderId, id })));
    const photos = isYes ? noted : [];
    port.send(conn, { kind: "holdAnswer", album: ask.album, ask: ask.ask, photos });
    log("holding.answered", { conn, asked: ask.photos.length, held: photos.length });
  }

  /** A yes that is not on the disk before it is sent would be forgotten when the app is killed. */
  function isYesSaved(photos: readonly NotedPhoto[]): boolean {
    try {
      saidYes.add(photos);
      return true;
    } catch (thrown: unknown) {
      logError("holding.sayYes")(thrown);
      return false;
    }
  }

  /** Nobody else has it, or only phones that were not seen for 30 days: those may be gone for good, and nobody asks them now. */
  function mayBeLast(mark: HolderMark | undefined): boolean {
    return mark === "onlyHere" || mark === "notSeenLately";
  }

  async function countLastCopies(album: HoldingAlbum): Promise<number | "unknown"> {
    const { folderId, selfKey } = album;
    await album.readNotes();
    const photos = await list(folderId);
    const marks = await album.marks();
    const isLacking = await album.lacksPhotos(new Set(photos.map(({ id }) => id)));
    const notes = album.notes();
    const isUncertain = isLacking || saidYes.isUnknown();
    if (notes === undefined || isUncertain) return "unknown";
    const last = photos.filter(
      ({ id, drive }) =>
        // This person's own photos go with them: the page says so apart.
        drive.key !== selfKey &&
        notes.has(id) &&
        (saidYes.has({ folderId, id }) || mayBeLast(marks.get(id))),
    );
    return last.length;
  }

  /** Ends with "unknown" when the count fails or takes too long. */
  function countInTime(album: HoldingAlbum): Promise<number | "unknown"> {
    return new Promise((resolve) => {
      const timer = clock.setTimeout(LEAVE_LOOK_MS, {
        cb() {
          log("error", { where: "holding.countLastCopies", err: "timed out" });
          resolve("unknown");
        },
      });
      void countLastCopies(album)
        .catch((thrown: unknown) => {
          logError("holding.countLastCopies")(thrown);
          return "unknown" as const;
        })
        .then((count) => {
          clock.clearTimeout(timer);
          resolve(count);
        });
    });
  }

  /** One ask of a phone at a time. Of those that come meanwhile only the newest is answered: the phone waits for no other. */
  async function answerInTurn(ask: HoldAsk, options: HoldMessageFrom): Promise<void> {
    const { conn } = options;
    if (answering.has(conn)) {
      nextAsks.set(conn, ask);
      return;
    }
    answering.add(conn);
    try {
      let next: HoldAsk | undefined = ask;
      while (next !== undefined) {
        await answer(next, options);
        next = nextAsks.get(conn);
        nextAsks.delete(conn);
      }
    } finally {
      answering.delete(conn);
    }
  }

  function tellProgress(now: ClearProgress): void {
    progress = now;
    port.onProgress(now);
  }

  /** Without `ids`: every original here that another phone may have. A photo without a note is not counted as here. */
  async function chooseFrom(album: HoldingAlbum, request: ClearRequest): Promise<ClearedRef[]> {
    const { folderId, ids } = request;
    const photos = await list(folderId);
    // A photo that an earlier run was clearing gets its note back first.
    await settle(folderId);
    const wanted = ids && new Set(ids);
    const marks = await album.marks();
    const notes = album.notes();
    const chosen: ClearedRef[] = [];
    for (const photo of photos) {
      const { id } = photo;
      const isWanted = wanted ? wanted.has(id) : marks.get(id) !== "onlyHere";
      if (isWanted && notes?.has(id) === true) chosen.push(refOf(photo));
    }
    return chosen;
  }

  async function clearNow(request: ClearRequest): Promise<ClearResult> {
    const { folderId } = request;
    const album = port.album(folderId);
    if (album === undefined) return NOTHING;
    const [refs] = await Promise.all([chooseFrom(album, request), album.provePhones()]);
    if (refs.length === 0) return NOTHING;
    const total = refs.length;
    tellProgress({ folderId, done: 0, total });
    try {
      const result = await clearPhotos(refs, {
        ...copies,
        fileOf: (ref) => (findAskable(ref) ? copyOf(ref) : undefined),
        giveSpaceBack: cleanUpNow,
        clock: port.clock,
        album: album.album,
        discoveryKeyOf: (key) => port.discoveryKeyOf(key),
        newAskId: () => port.newAskId(),
        phones: () => port.album(folderId)?.phones() ?? [],
        send: (conn, ask) => port.send(conn, ask),
        onAnswer(listener) {
          answerListeners.add(listener);
          return () => void answerListeners.delete(listener);
        },
        onProgress(now) {
          tellProgress(now);
          port.onChanged(folderId);
        },
      });
      const { cleared: gone, freedBytes } = result;
      log("holding.cleared", { asked: total, cleared: gone, freedBytes });
      return result;
    } finally {
      const isTold = progress?.done === total;
      progress = undefined;
      if (!isTold) port.onProgress({ folderId, done: total, total });
      for (const ref of refs) checked.delete(checkKeyOf(album, ref));
      port.onChanged(folderId);
    }
  }

  return {
    listed: (album) => void lists.set(album.folderId, album.photos),
    checkNotes,
    isCleared: (photo) => cleared.has(photo),
    isNoteRefused: (named) => withId(named).some((photo) => cleared.has(refOf(photo))),
    takeOffList(photo) {
      try {
        cleared.remove(photo);
      } catch (thrown: unknown) {
        logError("holding.takeOffList")(thrown);
      }
      return !cleared.has(photo);
    },
    received(message, options) {
      if (message.kind === "holdAsk") return answerInTurn(message, options);
      for (const listener of [...answerListeners]) listener(message, options.conn);
      return Promise.resolve();
    },
    async startLeaving(folderId) {
      leaving.add(folderId);
      const album = port.album(folderId);
      return album === undefined ? 0 : countInTime(album);
    },
    endLeaving: (folderId) => void leaving.delete(folderId),
    clear(request) {
      const result = lastClear.then(() => clearNow(request));
      lastClear = result.catch(() => undefined);
      return result;
    },
    clearing: () => progress,
    emptyAndGiveBack: (options) =>
      emptyAndGiveBack({ cleared, giveSpaceBack: cleanUpNow }, options),
    start() {
      if (cleared.isCleanupOwed()) void cleanUpLater();
    },
  };
}
