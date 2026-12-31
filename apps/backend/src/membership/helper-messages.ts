/**
 * The messages of a helper, for each of the three phones: the helper keeps asks
 * and hands them to the Admin, and the Admin's letters to the askers; the asker
 * asks for the Admin's card, sends its ask and takes the letter; the Admin takes
 * the asks. Rules in helping.ts and relayed-asks.ts;
 * photo-store keeps the connections, topics, drives and saved asks.
 */
import { keepWhenFull } from "../keep-when-full";
import type { KeptJsonFile } from "../kept-json-file";
import type { P2pLog } from "../p2p-log";
import { errText, short } from "../p2p-log";
import type { DriveStore } from "../ports/drive-store";
import { createAskPace } from "./ask-pace";
import type { AskOfSomebody } from "./helper";
import {
  type AlbumHere,
  type AlbumOfAdmin,
  askersFor,
  asksFor,
  cardsFor,
  codesServed,
  dropArrived,
  heldFor,
  type Helping,
  isHandedOn,
  keepCurrent,
  type KeptAsk,
  lettersFor,
  markHeld,
  takeAsk,
  takeHelp,
  takeLetter,
  yesLetters,
} from "./helping";
import { type AskText, type LetterText, readAsk, readCard, readLetter, writeAsk } from "./letters";
import type { Asker, FriendMessage, OverAsk, Signed } from "./records";
import { endMissing, keepListed, type RelayedAsk, takeRelayed } from "./relayed-asks";

/** An ask of this phone that waits for its answer. */
export interface WaitingAsk {
  code: string;
  /** The identity the link named: the Admin. */
  owner: string;
  askedAt: number;
}

/** Where a message came from: `sender` is proven. */
export interface Arrival {
  conn: number;
  sender: string;
}

export interface AskersArrival extends Arrival {
  /** The `help` of this phone they answer; unset when they came by themselves. */
  helpId?: number;
}

interface HandOverOptions {
  conn: number;
  owner: string;
  /** The `help` this answers. */
  helpId?: number;
}

interface GiveAskOptions {
  card: Signed;
  conn: number;
  /** The proven identity that showed the card. */
  helper: string;
}

interface WantCardOptions {
  conn: number;
  /** How often it may still be sent. */
  tries: number;
}

interface RelayOptions {
  code: string;
  helper: string;
}

interface SawOutboxOptions {
  identity: string;
  version: number;
}

interface CheckOptions {
  here: AlbumHere | undefined;
}

interface GiveUpOptions {
  conn: number;
}

interface SealOptions {
  boxKey: string;
}

interface LetterNotesOptions {
  /** The discovery key of the album's share key. */
  album: string;
}

interface PersonInAlbum {
  album: string;
  identity: string;
}

export interface HelperPorts {
  /** This device's identity drive. */
  ownIdentity(): string;
  sign: DriveStore["signAsIdentity"];
  verify: DriveStore["verifyIdentity"];
  /** Every open connection of a peer this version talks with, and who they say they are. */
  connections(): { conn: number; identity: string }[];
  provenIdentity(conn: number): Promise<string | undefined>;
  send(conn: number, message: FriendMessage): boolean;
  /** Where a helper keeps asks. */
  kept: KeptJsonFile<Helping>;
  topicOf(code: string): string;
  serveTopic(code: string): void;
  leaveTopic(code: string): void;
  /** This device is a Collaborator in the album, and `owner` its Admin. */
  isCollaborator(options: AlbumOfAdmin): boolean;
  /** This device has an album of this Admin, in whatever role: it is no Collaborator for a moment while an album moves. */
  hasAlbumOf(owner: string): boolean;
  /** The asks of this phone that wait now. */
  waitingAsks(): WaitingAsk[];
  /** Seals the ask to the Admin's key, files it in this phone's outbox, and gives it as filed; undefined when it is over. */
  fileSealed(ask: WaitingAsk, options: SealOptions): Promise<AskText | undefined>;
  /** The asks of this phone a letter can settle: those that wait, and each with a yes that did not open the album yet. */
  answerableAsks(): WaitingAsk[];
  /** Asker: settles this phone's ask with the Admin's letter, and is true once that is saved: the helper forgets its copy then. False when the ask is over, the letter is not about its drive, or a newer one came before. */
  takeAnswer(letter: LetterText): Promise<boolean>;
  /** This phone's key for album keys, as its asks carry it. */
  xwingKey(): Promise<string | undefined>;
  /** Helper: what of the album is here as it is now; undefined while it is closed. */
  albumHere(album: string): Promise<AlbumHere | undefined>;
  /** Helper: takes in the note of the asker a yes brings. True when this device gives them the album now, and the letter shows them that it may. */
  hearNotes(letter: LetterText, options: LetterNotesOptions): Promise<boolean>;
  /** Helper: the counter of the Admin's newest note on this person when it says they are out of the album. */
  outCounterOf(options: PersonInAlbum): number | undefined;
  /** This phone named this device its helper. */
  isMyHelper(identity: string): boolean;
  /**
   * Admin: `askers` came from a device that is, was or never was its helper. Returns the asks
   * that stay, though the list lacks them.
   */
  heardAskers(askers: readonly Asker[], arrival: AskersArrival): readonly AskOfSomebody[];
  /** This phone is Admin of the album with this code, and `helper` is its helper there. */
  mayRelay(options: RelayOptions): boolean;
  /** Helper: an ask came that was not here before, while its Admin was not connected. */
  keptWhileAway?(ask: PersonInAlbum & { owner: string; name: string }): void;
  /** The asks a helper brought changed. */
  relayedChanged(): void;
  now(): number;
  log: P2pLog;
}

type HelperMessage = Extract<
  FriendMessage,
  { kind: "help" | "cardWanted" | "card" | "ask" | "askers" | "letter" }
>;

type HelpMessage = Extract<FriendMessage, { kind: "help" }>;

const HELPER_KINDS: readonly string[] = ["help", "cardWanted", "card", "ask", "askers", "letter"];

/** True for a message that {@link HelperMessages.hear} takes. */
export function isHelperMessage(message: FriendMessage): message is HelperMessage {
  return HELPER_KINDS.includes(message.kind);
}

export interface HelperMessages {
  /** The albums are open: the helper goes on the topics it serves. */
  start(): void;
  /** An album, its lists or its keyring may have changed: what this device no longer helps with ends, and what each yes needs is looked for again. */
  albumsMayHaveChanged(): void;
  /** Helper: this person showed this device that they are in the album, so their ask is over, also when their own word about it was lost. */
  cameIn(person: PersonInAlbum): Promise<void>;
  hear(message: HelperMessage, arrival: Arrival): Promise<void>;
  /**
   * Asks everybody connected, or only `identity`, for the card of each ask that waits, and
   * again every {@link ASK_AGAIN_MS}. Not only who came through the link: a connection does not
   * tell its topic, since the side that was dialed is not told and one connection serves every
   * topic two phones share. They learn the topic of the link, and not its code.
   */
  wantCards(options?: { identity: string }): void;
  /** Tells each helper that has this ask that it is over. */
  takeBack(code: string): Promise<void>;
  /** The asks its helper brought this Admin. */
  relayed(): readonly RelayedAsk[];
  /** Admin: these asks are over, until the helper brings them again. */
  endRelayed(asks: readonly OverAsk[]): void;
  /** Admin: another device is the helper now, or none: what the one before brought is over. */
  helperChanged(): void;
  /** `outbox` is on the drive of `identity` at `version`: a relayed ask it lacks is over, unless the ask is newer. */
  sawOutbox(outbox: string, options: SawOutboxOptions): void;
  /** This device is on the topic of `code` as a helper. */
  serves(code: string): boolean;
  forget(conn: number): void;
  close(): void;
}

/** The channel of a new connection opens a moment after the greeting. */
const SEND_AGAIN_MS = 1_000;
const SEND_TRIES = 5;
/** A helper may have had no card yet, or no place: it does not say. An ask it has already changes nothing there. */
export const ASK_AGAIN_MS = 2 * 60_000;
/** A burst of changes to an album ends in one look at what the letters need. */
const CHECK_SETTLE_MS = 200;
/** How soon to look again for what is still on its way from the Admin. */
const CHECK_AGAIN_MS = 2_000;
/** The Admin signs a new yes when the ask comes back. When that one is too old as well, the clocks are days apart, and the same ask would go round for as long as its asker is here. */
const TOO_OLD_MOST = 2;

function askName(ask: Pick<KeptAsk, "code" | "identity" | "askedAt">): string {
  return `${ask.code}:${ask.identity}:${ask.askedAt}`;
}

export function createHelperMessages(ports: HelperPorts): HelperMessages {
  const { log, verify } = ports;
  const kept = keepWhenFull(ports.kept, {
    onRefused: (error) => log("error", { where: "helper.save", err: errText(error) }),
  });
  const served = new Set<string>();
  /** By connection: the topics this phone asked it for a card with, by the time of the ask. */
  const wanted = new Map<number, Map<string, number>>();
  /** By connection: this phone's asks a helper there took, by code. */
  const given = new Map<number, Map<string, AskText>>();
  const timers = new Set<ReturnType<typeof setTimeout>>();
  const pace = createAskPace();
  /** By ask: how many yeses came for it that were too old already. */
  const tooOld = new Map<string, number>();
  let relayed: readonly RelayedAsk[] = [];
  let isStarted = false;
  let checkTimer: ReturnType<typeof setTimeout> | undefined;
  let isChecking = false;

  /** Saves what a helper keeps; false when nothing changed or the disk refused, and then the old value stands. */
  function keep(next: Helping): boolean {
    if (next === kept.load() || kept.keep(next, { mustSave: true })) return false;
    syncTopics();
    return true;
  }

  /** The same for what ended, or what this device has no longer. It holds also when the disk refuses: the old value would hand on a yes that is over. True when it is new. */
  function keepAnyway(next: Helping): boolean {
    const isNew = next !== kept.load();
    kept.keep(next);
    if (isNew) syncTopics();
    return isNew;
  }

  /** Answers for this moment, each once: many asks are for one album. */
  function isInNow(): (options: AlbumOfAdmin) => boolean {
    const known = new Map<string, boolean>();
    return ({ owner, album }) => {
      const key = `${owner}:${album}`;
      const isIn = known.get(key) ?? ports.isCollaborator({ owner, album });
      known.set(key, isIn);
      return isIn;
    };
  }

  function syncTopics(): void {
    const codes = codesServed(kept.load(), { isIn: isInNow() });
    for (const code of served) {
      if (codes.has(code)) continue;
      served.delete(code);
      ports.leaveTopic(code);
    }
    for (const code of codes) {
      if (served.has(code)) continue;
      served.add(code);
      ports.serveTopic(code);
    }
  }

  function endOld(): void {
    const hasAlbumOf = (owner: string) => ports.hasAlbumOf(owner);
    const outCounterOf = (each: PersonInAlbum) => ports.outCounterOf(each);
    const isIn = isInNow();
    const next = keepCurrent(kept.load(), { now: ports.now(), isIn, outCounterOf, hasAlbumOf });
    // An album this device came into, or left, changes the topics and not what is kept.
    if (!keepAnyway(next)) syncTopics();
  }

  function setRelayed(next: readonly RelayedAsk[]): void {
    if (next === relayed) return;
    relayed = next;
    ports.relayedChanged();
  }

  /** Helper: tells the Admin on `conn` whose asks it keeps, then hands over `asks`. */
  function handOver(asks: readonly Signed[], options: HandOverOptions): void {
    const { conn, owner, helpId } = options;
    const askers = askersFor(kept.load(), { owner });
    ports.send(conn, { kind: "askers", askers, ...(helpId === undefined ? {} : { helpId }) });
    for (const ask of asks) ports.send(conn, { kind: "ask", ...ask });
    log("helper.handedOver", { conn, owner: short(owner), asks: asks.length });
  }

  /** Helper: `connections` of `identity`, once proven to be theirs. */
  async function provenConnections(identity: string): Promise<number[]> {
    const claimed = ports.connections().filter((each) => each.identity === identity);
    const proven = await Promise.all(
      claimed.map(async ({ conn }) => {
        return (await ports.provenIdentity(conn)) === identity ? [conn] : [];
      }),
    );
    return proven.flat();
  }

  /** Helper: looks once a burst of changes is over. An earlier look that waits stays: one that never came would tell the Admin nothing. */
  function checkSoon(waitMs = CHECK_SETTLE_MS): void {
    if (checkTimer !== undefined || !isStarted) return;
    if (yesLetters(kept.load()).length === 0) return;
    checkTimer = setTimeout(() => {
      checkTimer = undefined;
      void checkLetters().catch((error: unknown) => {
        log("error", { where: "helper.check", err: errText(error) });
      });
    }, waitMs);
  }

  /** Helper: marks each yes with what this device has for its asker, tells the Admin what changed and hands on what it can. */
  async function checkLetters(): Promise<void> {
    if (isChecking) return checkSoon();
    isChecking = true;
    try {
      endOld();
      const albums = new Set(yesLetters(kept.load()).map(({ album }) => album));
      const changed = (await Promise.all([...albums].map(checkAlbum))).flat();
      if (!isStarted) return;
      const owners = new Set(changed.map(({ owner }) => owner));
      await Promise.all([...owners].map((owner) => tellAdmin(owner)));
      // A newer version of what was here before is news for the Admin only.
      const news = changed.filter(({ letter }) => !isHandedOn(letter));
      const askers = new Set(news.map(({ identity }) => identity));
      await Promise.all([...askers].map((identity) => handLetters(identity)));
    } finally {
      isChecking = false;
    }
    const here = new Set(ports.connections().map(({ identity }) => identity));
    const isMissing = yesLetters(kept.load()).some(({ owner, letter }) => {
      return !isHandedOn(letter) && here.has(owner);
    });
    if (isMissing) checkSoon(CHECK_AGAIN_MS);
  }

  type YesLetter = ReturnType<typeof yesLetters>[number];

  /** Looks once for all the yeses about this album. Those whose mark changed, as they were. */
  async function checkAlbum(album: string): Promise<YesLetter[]> {
    const here = await ports.albumHere(album);
    const letters = yesLetters(kept.load()).filter((yes) => yes.album === album);
    const changed: YesLetter[] = [];
    for (const yes of letters) {
      if (await checkLetter(yes, { here })) changed.push(yes);
    }
    return changed;
  }

  /** True when the mark changed. */
  async function checkLetter(yes: YesLetter, options: CheckOptions): Promise<boolean> {
    if (!isStarted) return false;
    const { here } = options;
    const { owner, album, letter } = yes;
    const { signed } = letter;
    const said = readLetter(signed, { from: owner, verify });
    const isHeard = said !== undefined && (await ports.hearNotes(said, { album }));
    if (!isStarted) return false;
    const held = isHeard && here ? heldFor(said, here) : undefined;
    return keepAnyway(markHeld(kept.load(), { signature: signed.signature, held }));
  }

  async function tellAdmin(owner: string): Promise<void> {
    const conns = await provenConnections(owner);
    endOld();
    for (const conn of conns) handOver([], { conn, owner });
  }

  async function handLetters(identity: string): Promise<void> {
    const conns = await provenConnections(identity);
    endOld();
    for (const conn of conns) {
      for (const { signed } of lettersFor(kept.load(), { identity })) {
        ports.send(conn, { kind: "letter", ...signed });
      }
    }
  }

  function onLetter(letter: Signed, arrival: Arrival): Promise<void> | void {
    const { conn, sender } = arrival;
    for (const ask of ports.answerableAsks()) {
      const said = readLetter(letter, { from: ask.owner, verify });
      const isMine = said?.to === ports.ownIdentity() && said.askedAt === ask.askedAt;
      if (isMine && said.answer.code === ask.code) {
        return onAnswer(said, { conn, owner: ask.owner });
      }
    }
    if (kept.load().admins[sender] === undefined) return log("helper.letterIgnored", { conn });
    endOld();
    const before = kept.load();
    const next = takeLetter(before, { letter, sender, now: ports.now(), verify });
    const isTooOld = next.asks.length < before.asks.length;
    const isKeptNow = isTooOld ? keepAnyway(next) : keep(next);
    log("helper.letter", { conn, isNew: isKeptNow, isTooOld });
    for (const each of isTooOld ? before.asks : []) {
      if (next.asks.includes(each)) continue;
      const name = askName(each);
      tooOld.set(name, (tooOld.get(name) ?? 0) + 1);
    }
    // Also for one that was here already: the Admin may have missed the last word.
    handOver([], { conn, owner: sender });
    if (!isKeptNow) return;
    checkSoon();
    const said = readLetter(letter, { from: sender, verify });
    if (said !== undefined) return handLetters(said.to);
  }

  /** Asker: the Admin's answer came through a helper, who has done its part for this ask. */
  async function onAnswer(letter: LetterText, options: HandOverOptions): Promise<void> {
    const { conn, owner } = options;
    const { answer, askedAt } = letter;
    const { code } = answer;
    if (!(await ports.takeAnswer(letter))) {
      return log("helper.answerRefused", { conn, code: short(code) });
    }
    log("helper.answered", { conn, code: short(code), answer: answer.answer });
    given.get(conn)?.delete(code);
    const xwingKey = await ports.xwingKey();
    if (xwingKey === undefined) return;
    const from = ports.ownIdentity();
    // The helper keeps no ask that is over, so nobody compares the version.
    const over = { v: 1, from, to: owner, code, askedAt, name: "", outboxVersion: 1 } as const;
    await giveUp({ ...over, xwingKey }, { conn });
  }

  /** Asker: tells the helper on `conn` that this ask is over. */
  async function giveUp(ask: AskText, options: GiveUpOptions): Promise<void> {
    const { sealedKey: _over, ...text } = ask;
    const [signError, signed] = await writeAsk(ports.sign, text);
    if (signError) return log("error", { where: "helper.giveUp", err: errText(signError) });
    ports.send(options.conn, { kind: "ask", ...signed });
  }

  function onHelp(message: HelpMessage, arrival: Arrival): void {
    const { conn, sender } = arrival;
    const { card, albums, over, id: helpId } = message;
    if (ports.hasAlbumOf(sender)) {
      const helper = ports.ownIdentity();
      keep(takeHelp(kept.load(), { owner: sender, helper, card, albums, over, verify }));
    }
    endOld();
    const state = kept.load();
    if (state.admins[sender] === undefined) {
      log("helper.notHelping", { conn });
      // An Admin who ended the help says so until they hear that it is known.
      if (albums.length > 0) return;
    }
    handOver(asksFor(state, { owner: sender }), { conn, owner: sender, helpId });
  }

  function onCardWanted(topic: string, arrival: Arrival): void {
    endOld();
    const { conn, sender } = arrival;
    const isWanted = (code: string) => ports.topicOf(code) === topic;
    const letters = lettersFor(kept.load(), { identity: sender });
    const answer = letters.find(({ code }) => isWanted(code));
    if (answer) ports.send(conn, { kind: "letter", ...answer.signed });
    // The card too: the answer can be to an earlier ask of theirs, and then this one still has to come here.
    for (const card of cardsFor(kept.load(), { isWanted, isIn: isInNow() })) {
      ports.send(conn, { kind: "card", ...card });
    }
  }

  /** Asker: gives `ask` to the helper on `conn`, whose card this is. */
  async function giveAsk(ask: WaitingAsk, options: GiveAskOptions): Promise<void> {
    const { card, conn, helper } = options;
    const said = readCard(card, { from: ask.owner, helper, verify });
    if (said === undefined) return log("helper.cardRefused", { conn, code: short(ask.code) });
    const text = await ports.fileSealed(ask, said);
    if (text === undefined) return;
    const [signError, signed] = await writeAsk(ports.sign, text);
    if (signError) return log("error", { where: "helper.ask", err: errText(signError) });
    const isWaiting = ports.waitingAsks().some(({ code, askedAt }) => {
      return code === text.code && askedAt === text.askedAt;
    });
    if (!isWaiting || !ports.send(conn, { kind: "ask", ...signed })) return;
    given.set(conn, (given.get(conn) ?? new Map()).set(text.code, text));
    log("helper.asked", { conn, code: short(text.code) });
  }

  /** Asker: a card counts only for the asks this phone wanted it for on that connection. */
  async function onCard(card: Signed, arrival: Arrival): Promise<void> {
    const { conn, sender: helper } = arrival;
    const topics = wanted.get(conn);
    const asked = ports.waitingAsks().filter(({ code, askedAt }) => {
      return topics?.get(ports.topicOf(code)) === askedAt;
    });
    await Promise.all(asked.map((ask) => giveAsk(ask, { card, conn, helper })));
  }

  function onAsk(ask: Signed, arrival: Arrival): Promise<void> | void {
    const said = readAsk(ask, { verify });
    if (said?.to === ports.ownIdentity()) return onRelayed(said, arrival);
    return onAskToKeep(ask, arrival);
  }

  /** Admin: an ask through a helper. */
  function onRelayed(ask: AskText, arrival: Arrival): void {
    const { conn, sender } = arrival;
    if (!ports.mayRelay({ code: ask.code, helper: sender })) {
      return log("helper.relayRefused", { conn, code: short(ask.code) });
    }
    setRelayed(takeRelayed(relayed, { ask, helper: sender }));
  }

  /** Helper: an ask to keep for the Admin, who hears it at once when they are here. */
  async function onAskToKeep(ask: Signed, arrival: Arrival): Promise<void> {
    const { conn, sender } = arrival;
    endOld();
    const said = readAsk(ask, { verify });
    if (said === undefined) return log("helper.ask", { conn, from: short(sender), isKept: false });
    const { to: owner, code, askedAt, sealedKey } = said;
    if ((tooOld.get(askName({ code, identity: sender, askedAt })) ?? 0) >= TOO_OLD_MOST) {
      return log("helper.ask", { conn, from: short(sender), isKept: false });
    }
    const isAway = !ports.connections().some(({ identity }) => identity === owner);
    const now = ports.now();
    const before = kept.load();
    const next = takeAsk(before, { ask, sender, now, verify, isIn: isInNow() });
    const hasOne = askersFor(before, { owner }).some((asker) => {
      return asker.code === code && asker.identity === sender;
    });
    const paced = { asker: sender, owner, code, now, hasOne };
    const isTooSoon = next !== before && sealedKey !== undefined && pace.isTooSoon(paced);
    const isKept = !isTooSoon && keep(next);
    log("helper.ask", { conn, from: short(sender), isKept });
    if (!isKept) return;
    if (sealedKey !== undefined) pace.took(paced);
    const admins = await provenConnections(owner);
    endOld();
    if (isAway && !hasOne) {
      const { album } = kept.load().asks.find((each) => each.ask === ask) ?? {};
      if (album) ports.keptWhileAway?.({ owner, album, identity: sender, name: said.name });
    }
    for (const admin of admins) {
      // None when the ask was taken back: `askers` tells that.
      const isHere = asksFor(kept.load(), { owner }).includes(ask);
      handOver(isHere ? [ask] : [], { conn: admin, owner });
    }
  }

  function onAskers(askers: readonly Asker[], arrival: AskersArrival): void {
    const { conn, sender } = arrival;
    log("helper.askers", { conn, from: short(sender), askers: askers.length });
    const unsure = ports.heardAskers(askers, arrival);
    const next = keepListed(relayed, { helper: sender, askers: [...askers, ...unsure] });
    if (next.length !== relayed.length) setRelayed(next);
  }

  /** Asks `conn` for the card of one ask, and again later while the ask waits; sooner while the channel is not open. */
  function wantCard(ask: WaitingAsk, options: WantCardOptions): void {
    const { conn, tries } = options;
    const topic = ports.topicOf(ask.code);
    const asked = wanted.get(conn) ?? new Map<string, number>();
    if (asked.get(topic) === ask.askedAt) return;
    const isSent = ports.send(conn, { kind: "cardWanted", topic });
    if (isSent) wanted.set(conn, asked.set(topic, ask.askedAt));
    if (!isSent && tries <= 1) return;
    const timer = setTimeout(
      () => {
        timers.delete(timer);
        const isWaiting = ports.waitingAsks().some(({ code, askedAt }) => {
          return code === ask.code && askedAt === ask.askedAt;
        });
        const isHere = ports.connections().some((each) => each.conn === conn);
        if (!isWaiting || !isHere) return;
        if (isSent) wanted.get(conn)?.delete(topic);
        wantCard(ask, { conn, tries: isSent ? SEND_TRIES : tries - 1 });
      },
      isSent ? ASK_AGAIN_MS : SEND_AGAIN_MS,
    );
    timers.add(timer);
  }

  return {
    start() {
      isStarted = true;
      endOld();
      syncTopics();
      checkSoon();
    },
    albumsMayHaveChanged() {
      if (!isStarted) return;
      endOld();
      checkSoon();
    },
    async cameIn(person) {
      if (!isStarted) return;
      const before = kept.load();
      const next = dropArrived(before, person);
      if (!keep(next)) return;
      const over = before.asks.filter((each) => !next.asks.includes(each));
      const owners = new Set(over.map(({ owner }) => owner));
      await Promise.all([...owners].map((owner) => tellAdmin(owner)));
    },
    async hear(message, arrival) {
      if (!isStarted) return;
      if (message.kind === "help") return onHelp(message, arrival);
      if (message.kind === "cardWanted") return onCardWanted(message.topic, arrival);
      if (message.kind === "askers") {
        const { askers, helpId } = message;
        return onAskers(askers, { ...arrival, helpId });
      }
      const { text, publicKey, signature } = message;
      const signed = { text, publicKey, signature };
      if (message.kind === "letter") return onLetter(signed, arrival);
      return message.kind === "card" ? onCard(signed, arrival) : onAsk(signed, arrival);
    },
    wantCards(options) {
      if (!isStarted) return;
      for (const { conn, identity } of ports.connections()) {
        if (options !== undefined && options.identity !== identity) continue;
        for (const ask of ports.waitingAsks()) {
          // The Admin reads the ask off this phone's own drive.
          if (ask.owner !== identity) wantCard(ask, { conn, tries: SEND_TRIES });
        }
      }
    },
    async takeBack(code) {
      const taken = [...given].flatMap(([conn, asks]) => {
        const ask = asks.get(code);
        asks.delete(code);
        return ask === undefined ? [] : [{ conn, ask }];
      });
      await Promise.all(taken.map(({ conn, ask }) => giveUp(ask, { conn })));
    },
    relayed: () => relayed,
    endRelayed(asks) {
      const over = new Set(asks.map(askName));
      const next = relayed.filter(({ ask: { code, from, askedAt } }) => {
        return !over.has(askName({ code, identity: from, askedAt }));
      });
      if (next.length !== relayed.length) setRelayed(next);
    },
    helperChanged() {
      const next = relayed.filter(({ helper }) => ports.isMyHelper(helper));
      if (next.length !== relayed.length) setRelayed(next);
    },
    sawOutbox(outbox, options) {
      relayed = endMissing(relayed, { ...options, outbox });
    },
    serves: (code) => served.has(code),
    forget(conn) {
      wanted.delete(conn);
      given.delete(conn);
    },
    close() {
      for (const timer of timers) clearTimeout(timer);
      timers.clear();
      clearTimeout(checkTimer);
      isStarted = false;
    },
  };
}
