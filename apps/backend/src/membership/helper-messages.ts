/**
 * The messages of a helper, for each of the three phones: the helper keeps asks
 * and hands them to the Admin, the asker asks for the Admin's card and sends its
 * ask, and the Admin takes the asks. Rules in helping.ts and relayed-asks.ts;
 * photo-store keeps the connections, topics, drives and saved asks.
 */
import type { KeptJsonFile } from "../kept-json-file";
import type { P2pLog } from "../p2p-log";
import { errText, short } from "../p2p-log";
import type { DriveStore } from "../ports/drive-store";
import { createAskPace } from "./ask-pace";
import {
  type AlbumOfAdmin,
  askersFor,
  asksFor,
  cardsFor,
  codesServed,
  type Helping,
  keepCurrent,
  takeAsk,
  takeHelp,
} from "./helping";
import { type AskText, readAsk, readCard, writeAsk } from "./letters";
import type { Asker, FriendMessage, Signed } from "./records";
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

interface HandOverOptions {
  conn: number;
  owner: string;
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

interface SealOptions {
  boxKey: string;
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
  /** This phone is Admin of the album with this code, and `helper` is in it. */
  mayRelay(options: RelayOptions): boolean;
  /** The asks a helper brought changed. */
  relayedChanged(): void;
  now(): number;
  log: P2pLog;
}

type HelperMessage = Extract<
  FriendMessage,
  { kind: "help" | "cardWanted" | "card" | "ask" | "askers" }
>;

type HelpMessage = Extract<FriendMessage, { kind: "help" }>;

const HELPER_KINDS: readonly string[] = ["help", "cardWanted", "card", "ask", "askers"];

/** True for a message that {@link HelperMessages.hear} takes. */
export function isHelperMessage(message: FriendMessage): message is HelperMessage {
  return HELPER_KINDS.includes(message.kind);
}

export interface HelperMessages {
  /** The albums are open: the helper goes on the topics it serves. */
  start(): void;
  /** An album may have changed: what this device no longer helps with ends. */
  albumsMayHaveChanged(): void;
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
  /** The asks helpers brought this Admin. */
  relayed(): readonly RelayedAsk[];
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

export function createHelperMessages(ports: HelperPorts): HelperMessages {
  const { kept, log, verify } = ports;
  const served = new Set<string>();
  /** By connection: the topics this phone asked it for a card with, by the time of the ask. */
  const wanted = new Map<number, Map<string, number>>();
  /** By connection: this phone's asks a helper there took, by code. */
  const given = new Map<number, Map<string, AskText>>();
  const timers = new Set<ReturnType<typeof setTimeout>>();
  const pace = createAskPace();
  let relayed: readonly RelayedAsk[] = [];
  let isStarted = false;

  /** Saves what a helper keeps; false when nothing changed or the disk refused, and then the old value stands. */
  function keep(next: Helping): boolean {
    if (next === kept.load()) return false;
    try {
      kept.save(next);
    } catch (error: unknown) {
      log("error", { where: "helper.save", err: errText(error) });
      return false;
    }
    syncTopics();
    return true;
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
    const next = keepCurrent(kept.load(), { now: ports.now(), isIn: isInNow(), hasAlbumOf });
    // An album this device came into, or left, changes the topics and not what is kept.
    if (!keep(next)) syncTopics();
  }

  function setRelayed(next: readonly RelayedAsk[]): void {
    if (next === relayed) return;
    relayed = next;
    ports.relayedChanged();
  }

  /** Helper: tells the Admin on `conn` whose asks it keeps, then hands over `asks`. */
  function handOver(asks: readonly Signed[], options: HandOverOptions): void {
    const { conn, owner } = options;
    ports.send(conn, { kind: "askers", askers: askersFor(kept.load(), { owner }) });
    for (const ask of asks) ports.send(conn, { kind: "ask", ...ask });
    log("helper.handedOver", { conn, owner: short(owner), asks: asks.length });
  }

  function onHelp(message: HelpMessage, arrival: Arrival): void {
    const { conn, sender } = arrival;
    const { card, albums } = message;
    if (ports.hasAlbumOf(sender)) {
      const helper = ports.ownIdentity();
      keep(takeHelp(kept.load(), { owner: sender, helper, card, albums, verify }));
    }
    endOld();
    const state = kept.load();
    if (state.admins[sender] === undefined) return log("helper.notHelping", { conn });
    handOver(asksFor(state, { owner: sender }), { conn, owner: sender });
  }

  function onCardWanted(topic: string, arrival: Arrival): void {
    endOld();
    const isWanted = (code: string) => ports.topicOf(code) === topic;
    for (const card of cardsFor(kept.load(), { isWanted, isIn: isInNow() })) {
      ports.send(arrival.conn, { kind: "card", ...card });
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
    const { to: owner, code, sealedKey } = said;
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
    const admins = ports.connections().filter(({ identity }) => identity === owner);
    await Promise.all(
      admins.map(async (admin) => {
        if ((await ports.provenIdentity(admin.conn)) !== owner) return;
        // None when the ask was taken back: `askers` tells that.
        const isHere = asksFor(kept.load(), { owner }).includes(ask);
        handOver(isHere ? [ask] : [], { conn: admin.conn, owner });
      }),
    );
  }

  function onAskers(askers: readonly Asker[], arrival: Arrival): void {
    const { conn, sender } = arrival;
    log("helper.askers", { conn, from: short(sender), askers: askers.length });
    const next = keepListed(relayed, { helper: sender, askers });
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
    },
    albumsMayHaveChanged() {
      if (isStarted) endOld();
    },
    async hear(message, arrival) {
      if (!isStarted) return;
      if (message.kind === "help") return onHelp(message, arrival);
      if (message.kind === "cardWanted") return onCardWanted(message.topic, arrival);
      if (message.kind === "askers") return onAskers(message.askers, arrival);
      const { text, publicKey, signature } = message;
      const signed = { text, publicKey, signature };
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
      await Promise.all(
        taken.map(async ({ conn, ask }) => {
          const { sealedKey: _over, ...text } = ask;
          const [signError, signed] = await writeAsk(ports.sign, text);
          if (signError) log("error", { where: "helper.takeBack", err: errText(signError) });
          else ports.send(conn, { kind: "ask", ...signed });
        }),
      );
    },
    relayed: () => relayed,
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
      isStarted = false;
    },
  };
}
