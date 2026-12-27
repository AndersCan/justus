import type { ClearProgress, ClearResult, KeptWhy } from "@justus/core";
import type { Clock } from "@mantaq/core";
import type { Drive } from "../ports/drive-store.ts";
import { clearPhotosMachine, type ClearRoundPort } from "./clear-photos-machine.ts";
import type { ClearedRef, ClearingList } from "./cleared-list.ts";
import { type HoldAnswer, type HoldAsk, MAX_ASKED_IDS } from "./hold-messages.ts";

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
  drive: Pick<Drive, "bytesHere" | "clearWhenIdle" | "has" | "sentWithin">;
  path: string;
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
  /** Never the same twice, also after a restart: an answer to an old ask must not count. */
  newAskId(): string;
  /** The phones connected now. Asked again when an answer counts, so it must not be remembered. */
  phones(): AskablePhone[];
  /** What it returns says nothing about arrival: only an answer counts. */
  send(conn: number, ask: HoldAsk): void;
  /** Calls `listener` with each answer and the connection it came over. Returns a stop function. */
  onAnswer(listener: (answer: HoldAnswer, conn: number) => void): () => void;
  onProgress(progress: ClearProgress): void;
}

type CopyEnd =
  | { kind: "gone"; freedBytes: number }
  | { kind: "inUse" }
  /** How much of it is gone is not known. It stays on the list, and the next start settles it. */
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

/** Says again that this phone has them, where that is true, and takes them off the list. One that fails stays on it for the next start. */
async function keepCopies(refs: readonly ClearedRef[], port: CopiesPort): Promise<void> {
  const settled: ClearedRef[] = [];
  for (const ref of refs.filter((listed) => port.cleared.has(listed))) {
    try {
      const file = port.fileOf(ref);
      const isWhole = file !== undefined && (await file.drive.has(file.path));
      await (isWhole ? port.putNoteBack(ref) : port.withdrawNote(ref));
      settled.push(ref);
    } catch {
      // The entry stays, so this phone answers no for it until the next start.
    }
  }
  port.cleared.keep(settled);
}

/** Marked as owed first: closed on the way, the app goes on with it at the next start. Answers whether the space is back. */
async function giveSpaceBack(port: CopiesPort): Promise<boolean> {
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

/** One ask and what follows from its answers, for at most `MAX_ASKED_IDS` photos with different ids. */
async function runRound(refs: readonly ClearedRef[], deps: ClearPhotosDeps): Promise<RoundEnd> {
  const { cleared, album } = deps;
  const byId = new Map(refs.map((ref) => [ref.id, ref]));
  const ask = deps.newAskId();
  const asked = new Map<number, string>();
  const answered = new Set<number>();
  /** Which connections said yes, by photo. */
  const yes = new Map<string, Set<number>>();
  const end: RoundEnd = { cleared: 0, freedBytes: 0, inUse: 0 };

  function refsOf(ids: readonly string[]): ClearedRef[] {
    return ids.flatMap((id) => byId.get(id) ?? []);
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

  async function clearBytes(ids: readonly string[]): Promise<string[]> {
    const idle: ClearedRef[] = [];
    for (const ref of refsOf(ids)) {
      const isInUse = await wasSentLately(ref).catch(() => true);
      if (isInUse) end.inUse++;
      else idle.push(ref);
    }
    /** Not to be listed as held again: the photos that are gone, and those of which that is not known. */
    const notHeld: string[] = [];
    for (const ref of idle) {
      // Looked at right before each one: the phone that said yes may be gone by now, or out of the album.
      if (!hasYes(ref)) continue;
      const copy = await deleteCopy(ref, deps);
      if (copy.kind !== "inUse") notHeld.push(ref.id);
      if (copy.kind === "gone") {
        end.cleared++;
        end.freedBytes += copy.freedBytes;
      } else {
        end.inUse++;
      }
    }
    return notHeld;
  }

  const port: ClearRoundPort = {
    async withdrawNotes(ids) {
      cleared.add(refsOf(ids));
      for (const ref of refsOf(ids)) await deps.withdrawNote(ref);
    },
    askPhones(ids) {
      for (const phone of deps.phones()) asked.set(phone.conn, phone.identity);
      for (const conn of asked.keys()) {
        deps.send(conn, { kind: "holdAsk", album, ask, ids: [...ids] });
      }
      if (asked.size === 0) void Promise.resolve().then(endWait);
    },
    clearBytes,
    putNotesBack: (ids) => keepCopies(refsOf(ids), deps),
  };

  cleared.hold(refs);
  const actor = clearPhotosMachine.create({
    clock: deps.clock,
    port,
    ids: refs.map((ref) => ref.id),
  });
  function endWait(): void {
    actor.send({ type: "everyoneAnswered" });
  }
  const stopListening = deps.onAnswer((answer, conn) => {
    const isForThisAsk = answer.ask === ask && answer.album === album;
    if (!isForThisAsk || !isInAlbumNow(conn)) return;
    const ids = answer.ids.filter((id) => byId.has(id));
    for (const id of ids) yes.set(id, (yes.get(id) ?? new Set()).add(conn));
    answered.add(conn);
    actor.send({ type: "phoneConfirmed", payload: { ids } });
    if (answered.size === asked.size) endWait();
  });
  await new Promise<void>((resolve) => {
    actor.on("done", { fn: resolve });
  });
  stopListening();
  cleared.letGo(refs);
  return end;
}

/** The photos an ask can name: a yes names only an id, so of two photos with one id neither can be asked for. */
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
 * Takes originals of one album off this phone, in rounds of `MAX_ASKED_IDS`, each run by `clearPhotosMachine`.
 * A photo goes only after another phone said yes in this round. One sent in the last 10 s or still read is kept as
 * `inUse`, one without a yes as `nobodyConfirmed`. One on the list already is left out. A second call waits.
 */
export function clearPhotos(
  refs: readonly ClearedRef[],
  deps: ClearPhotosDeps,
): Promise<ClearResult> {
  return inTurn(deps.cleared, () => clearInRounds(refs, deps));
}

async function finishOwed(port: CopiesPort): Promise<void> {
  const { cleared } = port;
  const owed = cleared.owed().filter((ref) => port.fileOf(ref) !== undefined);
  cleared.hold(owed);
  const whole: ClearedRef[] = [];
  let isFreed = false;
  for (const ref of owed) {
    const file = port.fileOf(ref);
    const isWhole = await file?.drive.has(file.path).catch(() => undefined);
    if (isWhole === true) whole.push(ref);
    // What could not be looked at waits for the next start.
    if (isWhole !== false) continue;
    const bytesHere = await file?.drive.bytesHere(file.path).catch(() => undefined);
    if (bytesHere === 0) continue;
    const copy = await deleteCopy(ref, port);
    if (copy.kind === "gone") isFreed = true;
  }
  await keepCopies(whole, port);
  cleared.letGo(owed);
  if (isFreed || cleared.isCleanupOwed()) await giveSpaceBack(port);
}

/**
 * Settles what an earlier run of the app left on the list, for the albums that are open. A photo that is whole here
 * is always kept, whatever happened before: the list can be an old one that a power cut brought back, and another
 * phone may have cleared its copy on this phone's word since. Any other stays on the list, and what is left of it is
 * deleted. Call it at the start, once an album is open, before that album's notes are checked against its bytes.
 */
export function finishClears(port: CopiesPort): Promise<void> {
  return inTurn(port.cleared, () => finishOwed(port));
}
