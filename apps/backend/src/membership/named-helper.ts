/**
 * The Admin's side of the helper they named: tells it which albums it helps in, signs the
 * answers for people who asked through it, and hears what it can hand over. Rules in helper.ts;
 * photo-store keeps the connections, the albums and what was answered.
 */
import type { KeptJsonFile } from "../kept-json-file";
import type { P2pLog } from "../p2p-log";
import { errText, short } from "../p2p-log";
import type { DriveStore, OpenResult } from "../ports/drive-store";
import {
  type AnsweredAsk,
  type AnswerName,
  type AnswerOnTheWay,
  answersOnTheWay,
  type AskOfSomebody,
  chooseHelper,
  confirmHelp,
  dropAnswers,
  endOldYeses,
  forgetPast,
  hearAskers,
  type HelperChoice,
  isReadyFor,
  isSameAsk,
  oweAnswer,
  signedAnswer,
  yesEndsAt,
} from "./helper";
import type { AskersArrival } from "./helper-messages";
import type { HeldVersions } from "./helping";
import { type AskText, type LetterText, writeCard, writeLetter } from "./letters";
import {
  type Answer,
  type Asker,
  type FriendMessage,
  type HelpedAlbum,
  MAX_ASKERS,
  type OverAsk,
  parseSealedAsk,
  type Signed,
} from "./records";
import type { RelayedAsk } from "./relayed-asks";

/** An album of this Admin for the helper. `isIn`: it is a Collaborator there now, and not on its way into the album's new drives. */
export type AlbumToHelp = HelpedAlbum & { folderId: string; isIn: boolean };

interface HelperOptions {
  helper: string;
}

interface FolderPersonOptions {
  folderId: string;
  identity: string;
}

interface AnsweredOptions extends FolderPersonOptions {
  answer: AnswerName;
}

interface AlbumDriveOptions {
  folderId: string;
  identity: string;
  /** A drive somebody asked with. */
  key: string;
}

export interface NamedHelperPorts {
  ownIdentity(): string;
  sign: DriveStore["signAsIdentity"];
  boxPublicKey: DriveStore["boxPublicKey"];
  openSealed: DriveStore["openSealed"];
  /** Every open connection of a peer this version talks with, and who they say they are. */
  connections(): { conn: number; identity: string }[];
  provenIdentity(conn: number): Promise<string | undefined>;
  send(conn: number, message: FriendMessage): boolean;
  kept: KeptJsonFile<HelperChoice>;
  /** The albums of this Admin that `helper` is a Collaborator in, or on its way into since the album moved. */
  albums(options: HelperOptions): AlbumToHelp[];
  /** `helper` is in an album of this Admin, or on its way into one. */
  isAround(options: HelperOptions): boolean;
  /** This phone's last write to the album's lists and keyring: a helper whose versions are from before lacks something. Undefined while that is not known. */
  versionsOf(folderId: string): HeldVersions | undefined;
  /** The asks that came through the helper. */
  relayed(): readonly RelayedAsk[];
  /** These asks are over: one of them counts again only when the helper brings it once more. */
  endRelayed(asks: readonly OverAsk[]): void;
  /** The album of this Admin with this code, also one of a link that is off. */
  folderOf(code: string): string | undefined;
  /** Admin: the saved answer lets this person in, also while the keys for them are not written yet. */
  isLetIn(options: FolderPersonOptions): boolean;
  /** This person gets no new yes. */
  isBlocked(identity: string): boolean;
  /** Admin: this person was let in with this drive. */
  hasPlace(options: AlbumDriveOptions): boolean;
  /** Looks at the asks of `identity` and brings each answer to {@link NamedHelper.answer}. */
  deliver(identity: string): void;
  /** The help is about to end by itself, as `isAround` says no. */
  helpEnds(options: HelperOptions): void;
  /** The device named as the helper is another one now, or none. */
  helperChanged(): void;
  /** What the summary of these albums says changed; every album when unset. */
  summaryChanged(folderId?: string): void;
  now(): number;
  log: P2pLog;
}

export interface HelperSummary {
  identity: string;
  /** "ready" once the helper takes asks for the album through its link as it is now. */
  state: "waiting" | "ready";
  answersOnTheWay: number;
}

interface AnswerOptions {
  /** The answers this phone owes `identity`. */
  answers: readonly Answer[];
  /** The text of the helper's own "in" note, by album. */
  helperNotes: ReadonlyMap<string, string>;
}

interface LetterOptions extends AnswerOptions {
  ask: AskText;
  answer: LetterAnswer;
  folderId: string;
  key: string;
}

export interface NamedHelper {
  /** The albums are open. */
  start(): void;
  /** Names the helper, or ends the help. An error when it cannot be saved. */
  choose(helper: string | undefined): OpenResult<void>;
  isHelper(identity: string): boolean;
  hasHelper(): boolean;
  /** The helper, when an ask of `identity` came through it. */
  helperOf(identity: string): string | undefined;
  /** Who is in the albums, or a link, may have changed: the helper hears what is new. */
  albumsMayHaveChanged(): void;
  /** This phone wrote to an album's lists or keyring, or just found out when it did. */
  versionsMayHaveChanged(): void;
  /** The connection of `identity` just said who it is. */
  meet(identity: string): void;
  /** The asks that stay, though the list lacks them: the helper can have got them after it wrote it. */
  heard(askers: readonly Asker[], arrival: AskersArrival): readonly AskOfSomebody[];
  /** The asks that came through the helper changed. */
  relayedChanged(): void;
  /** This Admin just answered what `identity` asks for the album: it counts as on its way from here on. */
  answered(options: AnsweredOptions): void;
  /** `identity` showed this phone that they have the album: what they asked for it is over, whoever told them. */
  cameIn(options: FolderPersonOptions): void;
  /** The answer for `identity` was taken back. */
  tookBack(options: FolderPersonOptions): void;
  /** Signs each answer to an ask of `identity` that came through the helper, and sends it. */
  answer(identity: string, options: AnswerOptions): Promise<void>;
  /** Everybody whose ask came through the helper. */
  askers(): Set<string>;
  summaryOf(folderId: string): HelperSummary | undefined;
  /** Ends the held yeses of blocked people now, as a block is about to be lifted. */
  dropBlockedYeses(): Promise<void>;
  forget(conn: number): void;
  close(): void;
}

/** A burst of changes ends in one message. */
const SETTLE_MS = 100;
/** The channel of a new connection opens a moment after the greeting. */
const SEND_AGAIN_MS = 1_000;
const SEND_TRIES = 5;
/** How soon to tell a helper again that did not answer, twice as long each time: it may not have the album yet, or be too old an app. */
const TELL_AGAIN_MS = 2_000;
const TELL_AGAIN_MOST_MS = 60_000;
/** How soon to try an answer again that could not be signed, as the keys for the asker are not written. */
const SIGN_AGAIN_MS = 30_000;

interface Help {
  /** The albums, as JSON. */
  text: string;
  albums: readonly HelpedAlbum[];
}

interface Told extends Help {
  id: number;
  /** The asks this phone had from the helper by then: the answer names each one that is not over. */
  asks: readonly AskOfSomebody[];
  /** Nobody answered in time. */
  isDue: boolean;
  timer?: ReturnType<typeof setTimeout>;
}

interface HelpOptions {
  help: Help;
  card: Signed;
  over?: OverAsk[];
}

/** An answer that goes to its asker in a letter. */
type LetterAnswer = Extract<Answer, { answer: AnswerName }>;

/** The answer to this ask among `answers`, or undefined while it waits. */
function answerTo(ask: AskText, options: AnswerOptions): LetterAnswer | undefined {
  return options.answers.find((each): each is LetterAnswer => {
    if (each.code !== ask.code) return false;
    if (each.answer === "accepted") return true;
    if (each.answer === "linkOff") return each.askedAt === ask.askedAt;
    // An ask made after the No waits for an answer of its own.
    const { askedAt = ask.askedAt } = each;
    return each.answer === "declined" && ask.askedAt <= askedAt;
  });
}

function askName(ask: OverAsk): string {
  return `${ask.code}:${ask.identity}:${ask.askedAt}`;
}

/** The same letter, whenever it was signed. */
function bodyOf(text: LetterText): string {
  return JSON.stringify({ ...text, answeredAt: 0 });
}

interface SameLetterOptions {
  text: LetterText;
}

function isSameLetter(signed: string, options: SameLetterOptions): boolean {
  return bodyOf(JSON.parse(signed) as LetterText) === bodyOf(options.text);
}

export function createNamedHelper(ports: NamedHelperPorts): NamedHelper {
  const { kept, log } = ports;
  /** By connection: the albums a helper there was told last. */
  const told = new Map<number, Told>();
  /** By connection: how often a helper there was told without an answer. */
  const unanswered = new Map<number, number>();
  /** By asker: the next try to sign what they are owed. */
  const signing = new Map<string, ReturnType<typeof setTimeout>>();
  /** Each ask whose asker showed this phone that they are in the album. */
  const settled = new Set<string>();
  /** By connection: the asks a list there named. What was sent later on the same connection was written later. */
  const listed = new Map<number, AskOfSomebody[]>();
  let helpCount = 0;
  /** By connection: how often a message there found the channel closed. */
  const refusals = new Map<number, number>();
  /** By connection: the signatures of the letters sent there. */
  const sent = new Map<number, Set<string>>();
  /** By album: the summary its last event told of. */
  const shown = new Map<string, string>();
  /** The asks looked at once: another look is for an answer only. */
  const looked = new WeakSet<RelayedAsk>();
  let isStarted = false;
  let roundTimer: ReturnType<typeof setTimeout> | undefined;
  let isInRound = false;
  /** The choice now, while the disk refuses it. */
  let unsaved: HelperChoice | undefined;
  let yesTimer: ReturnType<typeof setTimeout> | undefined;

  function load(): HelperChoice {
    return unsaved ?? kept.load();
  }

  /** Saves the choice; an error when the disk refused, and then the old value stands. */
  function save(next: HelperChoice): OpenResult<void> {
    try {
      if (next !== kept.load()) kept.save(next);
      unsaved = undefined;
      return [null, undefined];
    } catch (error: unknown) {
      log("error", { where: "helperChoice.save", err: errText(error) });
      return [error instanceof Error ? error : new Error(errText(error)), null];
    }
  }

  /** Saves the choice and shows each album it changed something for. It holds also when the disk refuses: a yes that was taken back, or is over, must not go out again. */
  function keep(next: HelperChoice): void {
    const { helper } = next;
    const folders = helper === undefined ? [] : ports.albums({ helper });
    for (const { folderId } of folders) {
      if (!shown.has(folderId)) shown.set(folderId, summaryText(folderId));
    }
    if (save(next)[0]) unsaved = next;
    for (const { folderId } of folders) show(folderId);
  }

  function summaryText(folderId: string): string {
    return JSON.stringify(summaryOf(folderId) ?? null);
  }

  function show(folderId: string): void {
    const text = summaryText(folderId);
    if (shown.get(folderId) === text) return;
    shown.set(folderId, text);
    ports.summaryChanged(folderId);
  }

  function summaryOf(folderId: string): HelperSummary | undefined {
    const state = load();
    const { helper } = state;
    if (helper === undefined) return undefined;
    const album = ports.albums({ helper }).find((each) => each.folderId === folderId);
    if (album === undefined) return undefined;
    return {
      identity: helper,
      state: album.isIn && isReadyFor(state, album) ? "ready" : "waiting",
      answersOnTheWay: answersOnTheWay(state, { folderId, versions: ports.versionsOf(folderId) }),
    };
  }

  function choose(helper: string | undefined): OpenResult<void> {
    const before = load();
    const next = chooseHelper(before, { helper });
    if (next === before) return [null, undefined];
    const saved = save(next);
    if (saved[0]) return saved;
    log("helper.named", { helper: helper === undefined ? "none" : short(helper) });
    // The device before may be the same one again: it has to hear of its albums once more.
    for (const conn of told.keys()) forgetTold(conn);
    sent.clear();
    shown.clear();
    ports.helperChanged();
    ports.summaryChanged();
    roundSoon();
    return saved;
  }

  function roundSoon(waitMs = SETTLE_MS): void {
    if (!isStarted || roundTimer !== undefined) return;
    const { helper, past } = load();
    if (helper === undefined && past.length === 0) return;
    roundTimer = setTimeout(() => {
      roundTimer = undefined;
      void round().catch((error: unknown) => {
        log("error", { where: "helper.round", err: errText(error) });
      });
    }, waitMs);
  }

  /** Ends what is over and tells every helper here what it was not told yet. */
  async function round(): Promise<void> {
    if (isInRound) return roundSoon();
    isInRound = true;
    try {
      endYeses();
      endOld();
      const { helper, past } = load();
      const here = ports.connections().filter(({ identity }) => {
        return identity === helper || past.includes(identity);
      });
      await Promise.all(here.map(({ conn, identity }) => tell(conn, { helper: identity })));
    } finally {
      isInRound = false;
    }
  }

  /** Ends each yes that is too old for the helper, or for somebody this Admin blocked, and its ask. The helper brings the ask again when the asker still waits, and that gets a new yes unless they are blocked. */
  function endYeses(): OverAsk[] {
    const before = load();
    const current = endOldYeses(before, { now: ports.now() });
    keep(
      dropAnswers(current, ({ answer, identity }) => {
        return answer === "accepted" && ports.isBlocked(identity);
      }),
    );
    const { answers } = load();
    const over = before.answers.filter((each) => !answers.some((other) => isSameAsk(each, other)));
    if (over.length > 0) ports.endRelayed(over);
    waitForOldYes();
    return over;
  }

  /** Ends the held yeses of blocked people, and tells the helper here what is over. */
  async function dropBlockedYeses(): Promise<void> {
    const over = endYeses();
    const { helper } = load();
    if (helper === undefined || !isStarted || over.length === 0) return;
    await tellOver(over, { conns: await helperConnections(helper), helper });
  }

  /** The count has to end also when nothing else happens. */
  function waitForOldYes(): void {
    clearTimeout(yesTimer);
    if (!isStarted) return;
    const now = ports.now();
    const ends = load().answers.flatMap((each) => yesEndsAt(each) ?? []);
    const next = Math.min(...ends);
    if (Number.isFinite(next)) yesTimer = setTimeout(endYeses, next - now);
  }

  function endOld(): void {
    const { helper } = load();
    if (helper === undefined) return;
    // The switch is on their person sheet: without an album together nobody could turn it off.
    if (!ports.isAround({ helper })) {
      ports.helpEnds({ helper });
      return void choose(undefined);
    }
    const folders = new Set(ports.albums({ helper }).map(({ folderId }) => folderId));
    keep(dropAnswers(load(), ({ folderId }) => !folders.has(folderId)));
  }

  /** What `helper` has to know now, or undefined when they are nothing to this Admin. */
  function helpFor(helper: string): Help | undefined {
    const state = load();
    if (state.helper !== helper) {
      return state.past.includes(helper) ? { text: "[]", albums: [] } : undefined;
    }
    const albums = ports.albums({ helper }).map(({ album, code }) => ({ album, code }));
    if (albums.length === 0 && state.confirmed.length === 0) return undefined;
    return { text: JSON.stringify(albums), albums };
  }

  function isNews(conn: number, options: HelperOptions): boolean {
    const help = helpFor(options.helper);
    const before = told.get(conn);
    return help !== undefined && (help.text !== before?.text || before.isDue);
  }

  function forgetTold(conn: number): void {
    clearTimeout(told.get(conn)?.timer);
    told.delete(conn);
    unanswered.delete(conn);
  }

  /** The asks this phone has from its helper, answered or not. */
  function knownAsks(): AskOfSomebody[] {
    const asks = ports.relayed().map(({ ask }) => ({ code: ask.code, identity: ask.from }));
    for (const { code, identity } of load().answers) {
      const answered = { code, identity };
      if (!asks.some((ask) => isSameAsk(ask, answered))) asks.push(answered);
    }
    return asks;
  }

  /** Tells the helper on `conn`, and again later while it does not answer. */
  function sendHelp(conn: number, options: HelpOptions): boolean {
    if (!isStarted) return false;
    const { help, card, over } = options;
    helpCount += 1;
    const id = helpCount;
    const albums = [...help.albums];
    if (!send(conn, { kind: "help", id, card, albums, ...(over && { over }) })) return false;
    clearTimeout(told.get(conn)?.timer);
    const entry: Told = { ...help, id, asks: knownAsks(), isDue: false };
    const tries = unanswered.get(conn) ?? 0;
    entry.timer = setTimeout(
      () => {
        entry.isDue = true;
        roundSoon();
      },
      Math.min(TELL_AGAIN_MS * 2 ** tries, TELL_AGAIN_MOST_MS),
    );
    unanswered.set(conn, tries + 1);
    told.set(conn, entry);
    return true;
  }

  async function tell(conn: number, options: HelperOptions): Promise<void> {
    const { helper } = options;
    if (!isNews(conn, { helper })) return;
    if ((await ports.provenIdentity(conn)) !== helper) return;
    const [cardError, card] = await cardFor(helper);
    if (cardError) return log("error", { where: "helper.card", err: cardError.message });
    const help = helpFor(helper);
    if (!isStarted || help === undefined || !isNews(conn, { helper })) return;
    if (!sendHelp(conn, { help, card })) return;
    log("helper.told", { conn, helper: short(helper), albums: help.albums.length });
  }

  /** False when the channel is not open yet; the next round tries again, a few times. */
  function send(conn: number, message: FriendMessage): boolean {
    if (ports.send(conn, message)) return true;
    const tries = (refusals.get(conn) ?? 0) + 1;
    refusals.set(conn, tries);
    if (tries < SEND_TRIES) roundSoon(SEND_AGAIN_MS);
    return false;
  }

  /** Signed for this helper alone. The same words give the same signature. */
  async function cardFor(helper: string) {
    const [keyError, boxKey] = await ports.boxPublicKey();
    if (keyError) return [keyError, null] as const;
    return writeCard(ports.sign, { v: 1, from: ports.ownIdentity(), helper, boxKey });
  }

  interface ListOptions {
    conn: number;
    /** The `help` the list answers. */
    answeredTo: Told | undefined;
  }

  /**
   * The asks a list without them does not end. The helper wrote it before it had them, unless
   * they were on an earlier list on this connection, or it answers a `help` sent when this phone had them.
   */
  function unsureOf(askers: readonly Asker[], options: ListOptions): AskOfSomebody[] {
    const { conn, answeredTo } = options;
    const had = [...(listed.get(conn) ?? []), ...(answeredTo?.asks ?? [])];
    return knownAsks().filter((ask) => {
      return ![...had, ...askers].some((each) => isSameAsk(each, ask));
    });
  }

  function heard(askers: readonly Asker[], arrival: AskersArrival): readonly AskOfSomebody[] {
    const { conn, sender, helpId } = arrival;
    endYeses();
    const state = load();
    const last = told.get(conn);
    // One without its id was under way before this phone told anything.
    const answeredTo = helpId !== undefined && last?.id === helpId ? last : undefined;
    if (answeredTo) {
      clearTimeout(answeredTo.timer);
      answeredTo.isDue = false;
      unanswered.delete(conn);
    }
    if (state.past.includes(sender)) {
      const isOver = answeredTo?.text === "[]" && askers.length === 0;
      if (isOver) keep(forgetPast(state, { helper: sender }));
      return [];
    }
    if (state.helper !== sender) return [];
    const unsure = unsureOf(askers, { conn, answeredTo });
    listed.set(conn, [...askers]);
    const confirmed = answeredTo ? confirmHelp(state, answeredTo) : state;
    keep(hearAskers(confirmed, { askers, unsure }));
    // The helper can have missed a letter, or lost it.
    for (const answer of load().answers) {
      if (answer.isKept) continue;
      if (answer.letter === undefined) ports.deliver(answer.identity);
      else sendLetter(conn, answer);
    }
    return unsure;
  }

  function sendLetter(conn: number, { letter }: AnswerOnTheWay): void {
    if (letter === undefined) return;
    const { signature } = letter.signed;
    const before = sent.get(conn) ?? new Set<string>();
    if (before.has(signature)) return;
    if (ports.send(conn, { kind: "letter", ...letter.signed })) {
      sent.set(conn, before.add(signature));
    }
  }

  /** The connections of the helper, once proven to be theirs. */
  async function helperConnections(helper: string): Promise<number[]> {
    const claimed = ports.connections().filter(({ identity }) => identity === helper);
    const proven = await Promise.all(
      claimed.map(async ({ conn }) => {
        return (await ports.provenIdentity(conn)) === helper ? [conn] : [];
      }),
    );
    return proven.flat();
  }

  interface AnsweredAsOptions {
    folderId: string;
    answer: AnswerName;
  }

  function askedAs(ask: AskText, options: AnsweredAsOptions): AnsweredAsk {
    const { code, from: identity, askedAt } = ask;
    const { folderId, answer } = options;
    return { folderId, code, identity, askedAt, answer };
  }

  function openAsksOf(identity: string): AskText[] {
    return ports.relayed().flatMap(({ ask }) => {
      return ask.from === identity && ask.sealedKey !== undefined ? [ask] : [];
    });
  }

  function asksFor(options: FolderPersonOptions): AskText[] {
    const { folderId, identity } = options;
    return openAsksOf(identity).filter(({ code }) => ports.folderOf(code) === folderId);
  }

  function answered(options: AnsweredOptions): void {
    const asked = asksFor(options).map((ask) => askedAs(ask, options));
    keep(asked.reduce(oweAnswer, load()));
  }

  function cameIn(options: FolderPersonOptions): void {
    const { folderId, identity } = options;
    const owed = load().answers.filter((each) => {
      return each.folderId === folderId && each.identity === identity;
    });
    const open = asksFor(options).map(({ code, askedAt }) => ({ code, identity, askedAt }));
    for (const ask of [...open, ...owed]) settled.add(askName(ask));
    tookBack(options);
    if (identity !== load().helper) return;
    // It has the album now: before that it takes no `help`.
    for (const { conn, identity: here } of ports.connections()) {
      const last = told.get(conn);
      if (here !== identity || last === undefined || !unanswered.has(conn)) continue;
      last.isDue = true;
      unanswered.delete(conn);
    }
    roundSoon();
  }

  function tookBack(options: FolderPersonOptions): void {
    const { folderId, identity } = options;
    keep(
      dropAnswers(load(), (each) => {
        return each.folderId === folderId && each.identity === identity;
      }),
    );
  }

  async function giveAnswers(identity: string, options: AnswerOptions): Promise<void> {
    const { helper } = load();
    if (helper === undefined || !isStarted) return;
    endYeses();
    const asks = openAsksOf(identity);
    signAgainLater(identity);
    const outcomes = await Promise.all(asks.map((ask) => answerAsk(ask, options)));
    const over = outcomes.flatMap((each) => (each === undefined ? [] : [each]));
    const conns = await helperConnections(helper);
    if (load().helper !== helper) return;
    for (const conn of conns) {
      for (const each of load().answers) {
        if (each.identity === identity && !each.isKept) sendLetter(conn, each);
      }
    }
    if (over.length > 0) await tellOver(over, { conns, helper });
  }

  /** An answer without a letter is tried again: the keys for its asker can take long, or fail. */
  function signAgainLater(identity: string): void {
    if (signing.has(identity)) return;
    const timer = setTimeout(() => {
      signing.delete(identity);
      const isUnsigned = load().answers.some((each) => {
        return each.identity === identity && each.letter === undefined;
      });
      if (isUnsigned && openAsksOf(identity).length > 0) ports.deliver(identity);
    }, SIGN_AGAIN_MS);
    signing.set(identity, timer);
  }

  /** Signs the answer to one ask. Gives the ask back when the helper need not keep it. */
  async function answerAsk(ask: AskText, options: AnswerOptions): Promise<OverAsk | undefined> {
    const { code, from: identity, askedAt, sealedKey = "" } = ask;
    const over = { code, identity, askedAt };
    if (settled.has(askName(over))) return over;
    const [openError, bytes] = await ports.openSealed(sealedKey);
    const opened = openError ? undefined : parseSealedAsk(bytes);
    // Nobody can answer this one: it would only take a place.
    if (opened?.invite !== code || opened.identity !== identity) return over;
    const folderId = ports.folderOf(code);
    const answer = answerTo(ask, options);
    if (folderId === undefined) return over;
    const { key } = opened;
    const isYes = answer ? answer.answer === "accepted" : ports.isLetIn({ folderId, identity });
    // They have the album under another drive, so no helper can show this one on the lists.
    const isElsewhere = isYes && !ports.hasPlace({ folderId, identity, key });
    const isWaiting = answer === undefined && !isYes;
    // The ask stays on the helper, as after a Remove: one that is over there comes back every two minutes.
    const isRefused = isYes && ports.isBlocked(identity);
    if (isWaiting || isElsewhere || isRefused) {
      keep(dropAnswers(load(), (each) => each.code === code && each.identity === identity));
      return undefined;
    }
    if (answer === undefined) {
      // Let in, and the keys for them are not written yet.
      keep(oweAnswer(load(), askedAs(ask, { folderId, answer: "accepted" })));
      return undefined;
    }
    await writeTo({ ...options, ask, answer, folderId, key });
    return undefined;
  }

  async function writeTo(options: LetterOptions): Promise<void> {
    const { ask, answer, folderId, key, helperNotes } = options;
    const asked = askedAs(ask, { folderId, answer: answer.answer });
    keep(oweAnswer(load(), asked));
    const helperNote = helperNotes.get(folderId);
    const { identity, askedAt } = asked;
    const before = letterOf(asked);
    const answeredAt = Math.max(ports.now(), load().answeredAt + 1);
    const text: LetterText = {
      v: 1,
      to: identity,
      askedAt,
      answeredAt,
      key,
      answer,
      ...(asked.answer === "accepted" && helperNote !== undefined ? { helperNote } : {}),
    };
    if (before && isSameLetter(before.signed.text, { text })) return;
    const [signError, signed] = await writeLetter(ports.sign, text);
    if (signError) return log("error", { where: "helper.letter", err: signError.message });
    // Taken back, or signed by another call, while this one was signed.
    if (letterOf(asked)?.answeredAt !== before?.answeredAt) return;
    keep(
      signedAnswer(load(), {
        ask: asked,
        letter: { signed, answeredAt },
      }),
    );
    waitForOldYes();
  }

  function letterOf(ask: AnsweredAsk): AnswerOnTheWay["letter"] {
    return load().answers.find((each) => {
      return each.code === ask.code && each.identity === ask.identity;
    })?.letter;
  }

  interface OverOptions extends HelperOptions {
    conns: readonly number[];
  }

  /** Frees the places of asks that get no answer through the helper. */
  async function tellOver(over: readonly OverAsk[], options: OverOptions): Promise<void> {
    const { conns, helper } = options;
    const help = helpFor(helper);
    const [cardError, card] = await cardFor(helper);
    if (cardError || help === undefined || load().helper !== helper) return;
    for (const conn of conns) sendHelp(conn, { help, card, over: over.slice(0, MAX_ASKERS) });
    log("helper.over", { helper: short(helper), asks: over.length });
  }

  return {
    start() {
      isStarted = true;
      roundSoon();
    },
    choose,
    isHelper: (identity) => load().helper === identity,
    hasHelper: () => load().helper !== undefined,
    helperOf: (identity) => (openAsksOf(identity).length > 0 ? load().helper : undefined),
    albumsMayHaveChanged: () => roundSoon(),
    versionsMayHaveChanged() {
      const { answers } = load();
      for (const folderId of new Set(answers.map((each) => each.folderId))) show(folderId);
    },
    meet(identity) {
      const { helper, past } = load();
      if (identity === helper || past.includes(identity)) roundSoon();
    },
    heard,
    relayedChanged() {
      if (!isStarted) return;
      const isNew = ports.relayed().filter((each) => !looked.has(each));
      for (const each of isNew) looked.add(each);
      for (const identity of new Set(isNew.map(({ ask }) => ask.from))) ports.deliver(identity);
    },
    answered,
    cameIn,
    tookBack,
    answer: giveAnswers,
    askers: () => new Set(ports.relayed().map(({ ask }) => ask.from)),
    summaryOf,
    dropBlockedYeses,
    forget(conn) {
      forgetTold(conn);
      refusals.delete(conn);
      sent.delete(conn);
      listed.delete(conn);
    },
    close() {
      isStarted = false;
      clearTimeout(roundTimer);
      clearTimeout(yesTimer);
      for (const conn of told.keys()) forgetTold(conn);
      for (const timer of signing.values()) clearTimeout(timer);
    },
  };
}
