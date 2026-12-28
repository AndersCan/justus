import type { ClearProgress, ClearResult, EmptyResult, KeptWhy } from "@justus/core";
import type { Clock } from "@mantaq/core";
import type { Drive, WholeHere } from "../ports/drive-store.ts";
import type { ClearedRef, ClearingList } from "./cleared-list.ts";
import { type AskedPhoto, type HoldAnswer, type HoldAsk, MAX_ASKED_IDS } from "./hold-messages.ts";
import { createRealClock } from "./real-clock.ts";

/** How long the other phones have to say that they keep the photos. */
export const HOLD_ANSWER_MS = 10_000;
/** A phone that was sent a part of a photo this recently may be fetching the rest. */
const SENT_LATELY_MS = 10_000;
/** How long the reads of one photo have to end. */
const READS_END_MS = 5_000;

/** A connected phone whose owner proved who they are and is in the album. */
export interface AskablePhone {
  conn: number;
  identity: string;
}

export interface StoredCopy {
  drive: Pick<Drive, "bytesHere" | "clearWhenIdle" | "sentWithin" | "wholeHere">;
  path: string;
  /** Its size as its record says it. */
  bytes: number;
}

/** What clearing does to this phone's own copies. */
export interface CopiesPort {
  cleared: ClearingList;
  /** Undefined while its album is not open here, or when the photo is no longer listed. */
  fileOf(ref: ClearedRef): StoredCopy | undefined;
  withdrawNote(ref: ClearedRef): Promise<void>;
  /** Writes the note although the photo is still on the cleared list. */
  putNoteBack(ref: ClearedRef): Promise<void>;
  /** Ends its route and its download on this phone. */
  stopUsing(ref: ClearedRef): void;
  giveSpaceBack(): Promise<"given" | "owed">;
}

export interface ClearPhotosDeps extends CopiesPort {
  /** Real time unless given. */
  clock?: Clock | undefined;
  /** The discovery key of the album's key, as the ask names it. */
  album: string;
  /** Of the drive with that key, as the ask names it. */
  discoveryKeyOf(driveKey: string): string;
  /** Never the same twice, also after a restart: an answer to an old ask must not count. */
  newAskId(): string;
  /** The phones connected now. Asked again when an answer counts, so it must not be remembered. */
  phones(): AskablePhone[];
  /** What it returns says nothing about arrival: only an answer counts. */
  /** False when it did not go out: then that phone is not waited for. */
  send(conn: number, ask: HoldAsk): boolean;
  /** Calls `listener` with each answer and the connection it came over. Returns a stop function. */
  onAnswer(listener: (answer: HoldAnswer, conn: number) => void): () => void;
  onProgress(progress: ClearProgress): void;
}

type CopyEnd =
  | { kind: "gone"; freedBytes: number }
  | { kind: "inUse" }
  /** How much of it is gone is not known. It stays on the list until it is settled. */
  | { kind: "unfinished" };

interface RoundEnd {
  cleared: number;
  freedBytes: number;
  inUse: number;
}

const jobs = new WeakMap<ClearingList, Promise<unknown>>();

/** One job at a time on a list: a photo that one job puts back must not be cleared on a yes another job got earlier. */
function inTurn<Result>(list: ClearingList, job: () => Promise<Result>): Promise<Result> {
  const result = (jobs.get(list) ?? Promise.resolve()).then(job);
  jobs.set(
    list,
    result.catch(() => undefined),
  );
  return result;
}

/** Whether the photo is whole on this phone; not known for one that is not listed now. */
async function lookFor(ref: ClearedRef, port: CopiesPort): Promise<WholeHere> {
  const file = port.fileOf(ref);
  if (file === undefined) return "unknown";
  return await file.drive.wholeHere(file.path, { bytes: file.bytes });
}

async function deleteCopy(ref: ClearedRef, port: CopiesPort): Promise<CopyEnd> {
  const file = port.fileOf(ref);
  if (file === undefined) return { kind: "inUse" };
  const { drive, path } = file;
  try {
    port.stopUsing(ref);
    const freedBytes = await drive.bytesHere(path).catch(() => 0);
    const end = await drive.clearWhenIdle(path, { timeoutMs: READS_END_MS });
    return end === "busy" ? { kind: "inUse" } : { kind: "gone", freedBytes };
  } catch {
    return { kind: "unfinished" };
  }
}

/**
 * Says again that this phone has them, and takes them off the list. Only one that is certainly not whole loses its
 * note. One that fails stays on the list for the next start.
 */
async function keepCopies(refs: readonly ClearedRef[], port: CopiesPort): Promise<void> {
  const settled: ClearedRef[] = [];
  for (const ref of refs.filter((listed) => port.cleared.has(listed))) {
    try {
      const isGone = (await lookFor(ref, port)) === "notHere";
      await (isGone ? port.withdrawNote(ref) : port.putNoteBack(ref));
      settled.push(ref);
    } catch {
      // The entry stays, so this phone answers no for it until the next start.
    }
  }
  port.cleared.keep(settled);
}

/** Marked as owed first: closed on the way, the app goes on with it at the next start. Answers whether the space is back. */
async function giveSpaceBack(
  port: Pick<CopiesPort, "cleared" | "giveSpaceBack">,
): Promise<boolean> {
  try {
    port.cleared.setCleanupOwed(true);
    const end = await port.giveSpaceBack();
    if (end === "given") port.cleared.setCleanupOwed(false);
    return end === "given";
  } catch (thrown: unknown) {
    console.error(`[justus] space not given back: ${String(thrown)}`);
    return false;
  }
}

/**
 * One ask and what follows from its answers, for at most `MAX_ASKED_IDS` photos with different ids. A photo is
 * deleted only after another phone said yes in this round. When the app is closed on the way, the next start keeps
 * every photo that is still whole, and deletes what is left of the others.
 */
async function runRound(refs: readonly ClearedRef[], deps: ClearPhotosDeps): Promise<RoundEnd> {
  const { cleared, album, clock = createRealClock() } = deps;
  const byId = new Map(refs.map((ref) => [ref.id, ref]));
  const ask = deps.newAskId();
  const asked = new Map<number, string>();
  const answered = new Set<number>();
  /** Which connections said yes, by photo. */
  const yes = new Map<string, Set<number>>();
  const end: RoundEnd = { cleared: 0, freedBytes: 0, inUse: 0 };

  function askedAs(ref: ClearedRef): AskedPhoto {
    return { drive: deps.discoveryKeyOf(ref.driveKey), id: ref.id };
  }

  function wasAsked(photo: AskedPhoto): boolean {
    const ref = byId.get(photo.id);
    return ref !== undefined && askedAs(ref).drive === photo.drive;
  }

  /** The phone that was asked is still connected, as the same person, and in the album. */
  function isInAlbumNow(conn: number): boolean {
    return deps.phones().some((phone) => phone.conn === conn && phone.identity === asked.get(conn));
  }

  function hasYes(ref: ClearedRef): boolean {
    return [...(yes.get(ref.id) ?? [])].some(isInAlbumNow);
  }

  async function wasSentLately(ref: ClearedRef): Promise<boolean> {
    const file = deps.fileOf(ref);
    return file === undefined || (await file.drive.sentWithin(file.path, SENT_LATELY_MS));
  }

  async function clearBytes(confirmed: readonly ClearedRef[]): Promise<ClearedRef[]> {
    /** Not to be listed as held again: the photos that are gone, and those of which that is not known. */
    const notHeld: ClearedRef[] = [];
    for (const ref of confirmed) {
      const isInUse = await wasSentLately(ref).catch(() => true);
      if (isInUse || (await lookFor(ref, deps)) === "unknown") {
        end.inUse++;
        continue;
      }
      // Looked at right before each one: the phone that said yes may be gone by now, or out of the album.
      if (!hasYes(ref)) continue;
      const copy = await deleteCopy(ref, deps);
      if (copy.kind !== "inUse") notHeld.push(ref);
      if (copy.kind === "gone") {
        end.cleared++;
        end.freedBytes += copy.freedBytes;
      } else {
        end.inUse++;
      }
    }
    return notHeld;
  }

  let endWait = (): void => {};
  /** Ends once each photo has a yes, once every phone that was asked has answered, or when the time is over. */
  const waited = new Promise<void>((resolve) => {
    endWait = resolve;
  });
  function endWaitIfSettled(): void {
    if (yes.size === byId.size || answered.size === asked.size) endWait();
  }

  function askPhones(): void {
    for (const phone of deps.phones()) asked.set(phone.conn, phone.identity);
    const photos = refs.map(askedAs);
    for (const conn of [...asked.keys()]) {
      const isSent = deps.send(conn, { kind: "holdAsk", album, ask, photos });
      if (!isSent) asked.delete(conn);
    }
    endWaitIfSettled();
  }

  /** The photos another phone said yes to in time. Nobody is asked before all notes are off this phone's drive: two phones clearing at once must not count on each other. */
  async function findConfirmed(): Promise<ClearedRef[]> {
    cleared.add(refs);
    for (const ref of refs) await deps.withdrawNote(ref);
    askPhones();
    const timer = clock.setTimeout(HOLD_ANSWER_MS, { cb: endWait });
    await waited;
    clock.clearTimeout(timer);
    return refs.filter((ref) => yes.has(ref.id));
  }

  cleared.hold(refs);
  const stopListening = deps.onAnswer((answer, conn) => {
    const isForThisAsk = answer.ask === ask && answer.album === album;
    if (!isForThisAsk || !isInAlbumNow(conn)) return;
    for (const { id } of answer.photos.filter(wasAsked)) {
      yes.set(id, (yes.get(id) ?? new Set()).add(conn));
    }
    answered.add(conn);
    endWaitIfSettled();
  });
  // Without the notes taken back, or without an ask, everything stays.
  const confirmed = await findConfirmed().catch((): ClearedRef[] => []);
  // After a failure they stay on the list, and the next start settles them.
  const notHeld = await clearBytes(confirmed).catch(() => confirmed);
  // After a failure the next start writes the notes.
  await keepCopies(
    refs.filter((ref) => !notHeld.includes(ref)),
    deps,
  ).catch(() => undefined);
  stopListening();
  cleared.letGo(refs);
  return end;
}

/** The photos an ask can name: a note names only an id, so of two photos with one id neither can be asked for. */
function askableOf(refs: readonly ClearedRef[], deps: ClearPhotosDeps): ClearedRef[] {
  const perId = new Map<string, number>();
  for (const { id } of refs) perId.set(id, (perId.get(id) ?? 0) + 1);
  return refs.filter((ref) => perId.get(ref.id) === 1 && deps.fileOf(ref) !== undefined);
}

function uniqueRefs(refs: readonly ClearedRef[]): ClearedRef[] {
  return [...new Map(refs.map((ref) => [`${ref.driveKey}/${ref.id}`, ref])).values()];
}

function keptOf(counts: Record<KeptWhy, number>): ClearResult["kept"] {
  const { nobodyConfirmed, inUse } = counts;
  const kept: ClearResult["kept"] = [];
  if (nobodyConfirmed > 0) kept.push({ why: "nobodyConfirmed", count: nobodyConfirmed });
  if (inUse > 0) kept.push({ why: "inUse", count: inUse });
  return kept;
}

async function clearInRounds(
  refs: readonly ClearedRef[],
  deps: ClearPhotosDeps,
): Promise<ClearResult> {
  const wanted = uniqueRefs(refs).filter((ref) => !deps.cleared.has(ref));
  const askable = askableOf(wanted, deps);
  const sum: RoundEnd = { cleared: 0, freedBytes: 0, inUse: 0 };
  for (let start = 0; start < askable.length; start += MAX_ASKED_IDS) {
    const round = askable.slice(start, start + MAX_ASKED_IDS);
    const end = await runRound(round, deps);
    sum.cleared += end.cleared;
    sum.freedBytes += end.freedBytes;
    sum.inUse += end.inUse;
    const done = wanted.length - askable.length + start + round.length;
    deps.onProgress({ folderId: round[0].folderId, done, total: wanted.length });
  }
  const isSpaceBack = sum.cleared > 0 && (await giveSpaceBack(deps));
  const { cleared, inUse } = sum;
  const freedBytes = isSpaceBack ? sum.freedBytes : 0;
  const nobodyConfirmed = wanted.length - cleared - inUse;
  return { cleared, freedBytes, kept: keptOf({ nobodyConfirmed, inUse }) };
}

/**
 * Takes originals of one album off this phone, in rounds of `MAX_ASKED_IDS`.
 * A photo goes only after another phone said yes in this round. One sent in the last 10 s or still read is kept as
 * `inUse`, one without a yes as `nobodyConfirmed`. One on the list already is left out. A second call waits.
 */
export function clearPhotos(
  refs: readonly ClearedRef[],
  deps: ClearPhotosDeps,
): Promise<ClearResult> {
  return inTurn(deps.cleared, () => clearInRounds(refs, deps));
}

export interface EmptyOptions {
  /** Deletes the files, and answers with their bytes. */
  empty(): Promise<number>;
}

/** Deletes files that no photo needs, and gives their space back at once, as `clearPhotos` does. Waits for a clear. */
export function emptyAndGiveBack(
  port: Pick<CopiesPort, "cleared" | "giveSpaceBack">,
  options: EmptyOptions,
): Promise<EmptyResult> {
  return inTurn(port.cleared, async () => {
    const freedBytes = await options.empty();
    const isBack = freedBytes === 0 || (await giveSpaceBack(port));
    return isBack ? { freedBytes } : { freedBytes: 0, isSpaceOwed: true };
  });
}

/** What became of a photo that an earlier run left on the list. */
type OwedEnd = "settled" | "freed" | "undecided";

async function finishOne(ref: ClearedRef, port: CopiesPort): Promise<OwedEnd> {
  const whole = await lookFor(ref, port);
  if (whole === "unknown") return "undecided";
  if (whole === "here") {
    await keepCopies([ref], port);
    return port.cleared.has(ref) ? "undecided" : "settled";
  }
  const file = port.fileOf(ref);
  if ((await file?.drive.bytesHere(file.path)) === 0) return "settled";
  const copy = await deleteCopy(ref, port);
  return copy.kind === "gone" ? "freed" : "undecided";
}

async function finishOwed(refs: readonly ClearedRef[], port: CopiesPort): Promise<ClearedRef[]> {
  const { cleared } = port;
  const undecided: ClearedRef[] = [];
  let isFreed = false;
  for (const ref of refs) {
    // Opened meanwhile, so it is wanted here again.
    if (!cleared.has(ref)) continue;
    cleared.hold([ref]);
    const end = await finishOne(ref, port).catch((): OwedEnd => "undecided");
    cleared.letGo([ref]);
    if (end === "undecided") undecided.push(ref);
    if (end === "freed") isFreed = true;
  }
  if (isFreed || cleared.isCleanupOwed()) await giveSpaceBack(port);
  return undecided;
}

/**
 * Settles photos that an earlier run left on the list, before the notes are checked. One that is whole here is
 * always kept: a power cut can bring back an old list, and another phone may have cleared its copy on this phone's
 * word since. What is left of any other is deleted. Answers with those that could not be told, to be tried again.
 */
export function finishClears(refs: readonly ClearedRef[], port: CopiesPort): Promise<ClearedRef[]> {
  return inTurn(port.cleared, () => finishOwed(refs, port));
}
