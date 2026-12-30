/**
 * Tells phones and computers which new phone takes the place of which, and lets this device decide whom it
 * follows. Rules in new-phones.ts; photo-store keeps the connections and albums. Decision in
 * docs/adr/0011-a-lost-phone.md.
 */
import type { Whose } from "../devices/known-devices";
import { type Connected, createNewsTeller, type News } from "../devices/news-teller";
import { type KeepOptions, keepWhenFull } from "../keep-when-full";
import type { KeptJsonFile } from "../kept-json-file";
import type { FriendMessage, NewPhoneNews } from "../membership/records";
import { type P2pLog, short } from "../p2p-log";
import type { DriveStore } from "../ports/drive-store";
import { writePhoneAnswer } from "./new-phone-texts";
import {
  hearNewPhone,
  isAgreed,
  isFollowed,
  type NewPhone,
  type NewPhones,
  newsOf,
} from "./namings";
import {
  isReplacedAgain,
  namingsBefore,
  nextSilenceEnds,
  noDeleteUntil,
  type PhoneComputers,
  phoneNow,
  type PhonesView,
  type PhoneState,
  questionsFor,
  refusedPhones,
  settledPhones,
  standsFor,
  phonesReplacedBy,
  stateOf,
  saidYes,
  viewOf,
} from "./new-phones";

/** How often a device that waits for nothing else looks whether it is connected, to take a silence for a yes. */
export const LOOK_AGAIN_MS = 60_000;
/** Somebody who just connected can bring a no that waited: they are heard first, before a silence counts. */
export const HEAR_FIRST_MS = 5_000;
/**
 * Longest that those who just connected can keep a silence that is over from counting, in time this device is
 * connected: one peer that connects again and again must not stop it for good. Phones that come and go leave a
 * quiet moment long before that. A no that comes later still undoes it.
 */
export const HEAR_ALL_MS = 10 * 60_000;
/** The shortest wait before it looks again. */
const SOON_MS = 1_000;
/**
 * Counters go by the clock of the computer. One further ahead than this was made up, and could leave none above it
 * for a later phone. A hundred years: no real clock is off by that, not even one that starts at 1970.
 */
const MAX_COUNTER_AHEAD_MS = 100 * 365 * 24 * 60 * 60_000;
/** The oldest goes first. */
const MAX_EARLY = 200;
const MAX_EARLY_PER_SENDER = 20;
/** Longest a timer runs: a phone that slept looks at the clock again soon after it wakes. */
const MAX_TIMER_MS = 15 * 60_000;

export type NewPhoneMessage = Extract<FriendMessage, { kind: "newPhone" }>;

interface AboutOptions {
  person: string;
}

export interface NewPhoneMessagePorts {
  ownIdentity(): string;
  verify: DriveStore["verifyIdentity"];
  sign: DriveStore["signAsIdentity"];
  connections(): (Connected & { isProven?: boolean })[];
  provenIdentity(conn: number): Promise<string | undefined>;
  send(conn: number, message: NewPhoneMessage): boolean;
  kept: KeptJsonFile<NewPhones>;
  computers: PhoneComputers;
  /** Whose device it is by the lists of computers alone. */
  baseOf(identity: string): Whose;
  /** Whether that is a phone of this device's person or of a friend: what was named for them stays when there is too much. */
  isClose(phone: string): boolean;
  /** Whether this device knows that phone as a person of its own: it is in an album here, a friend, or this device's person. */
  isPerson(phone: string): boolean;
  /** Whether the device at the other end may hear about the person. */
  mayHearAbout(identity: string, options: AboutOptions): boolean;
  /** Who stands for whom changed, or a new phone was named. */
  changed(): void;
  now(): number;
  log: P2pLog;
}

interface AnswerOptions {
  phone: string;
  answer: "yes" | "no";
}

interface HearOptions {
  /** The device at the other end. */
  sender: string;
}

type Early = HearOptions & { news: NewPhoneNews };

export interface NewPhoneMessages {
  start(): void;
  all(): NewPhones;
  /** Whose device it is, with the new phones. */
  whose(identity: string): Whose;
  /** The phone that speaks for the person now. */
  phoneNow(identity: string): string;
  /** How far this device is with a phone that was named; undefined when none named it. */
  stateOf(phone: string): PhoneState | undefined;
  /** Whether the lost phone itself said yes to the one that took its place. */
  saidYes(old: string): boolean;
  /** What that phone says of a computer, also before it signed anything. */
  relationTo: PhonesView["relationTo"];
  listedBy: PhonesView["listedBy"];
  /** That person's phones, the first one first, without those that were refused. */
  phonesOf(person: string): string[];
  /** The new phones that can speak for the device's person: those followed. One that still waits speaks for itself and its own computers. */
  phonesFor(identity: string): readonly string[];
  /** The person's phones from before the one this device follows, which the same computer named: they broke or went missing. They speak for nobody. */
  phonesThatBroke(identity: string): readonly string[];
  /** The person's earlier phones whose place this one took. None while that is not decided, or when it was refused. */
  replacedBy(phone: string): ReadonlySet<string>;
  /** Whether the person's new phone took over without this computer: it gets nothing, and nobody removed it. */
  isLeftOut(computer: string): boolean;
  /** What a new phone has to hear before it can be named for that one. */
  newsBefore(phone: string): NewPhoneNews[];
  /** New phones nobody listens to. The same set while nothing changed. */
  refused(): ReadonlySet<string>;
  /** New phones this phone may say no to, and has not answered yet. */
  questions(): NewPhone[];
  /** Whether nothing that phone says may make this device delete anything yet. */
  mayNotDelete(identity: string): boolean;
  /** Until when nothing that phone says may make this device delete anything; undefined once that is allowed. */
  deleteHeldUntil(identity: string): number | undefined;
  /** This phone says whether the new phone is its person's. An error word when that is not saved. */
  answer(options: AnswerOptions): Promise<"notSaved" | "unknown" | undefined>;
  /** Takes in what this device signed itself. False when it is not on the disk. */
  put(news: NewPhoneNews, options?: KeepOptions): boolean;
  hear(message: NewPhoneMessage, options: HearOptions): void;
  /** What this device knows of computers, or who is connected, changed. Never throws. */
  mayDecide(): void;
  mayTellMore(): void;
  close(): void;
}

function versionOf(naming: NewPhone): string {
  const signatures = naming.answers.map(({ signed }) => signed.signature);
  return signatures.join();
}

export function createNewPhoneMessages(ports: NewPhoneMessagePorts): NewPhoneMessages {
  const { computers } = ports;
  const kept = keepWhenFull(ports.kept, {
    onRefused: (error) => ports.log("error", { where: "newPhone.save", err: String(error) }),
  });
  const all = kept.load;
  /** Namings by computers this device does not know as that person's, but may a moment later. */
  let early: Early[] = [];
  /** Whose each device is, until something changes. */
  const answered = new Map<string, Whose>();
  const phonesAnswered = new Map<string, readonly string[]>();
  const brokenAnswered = new Map<string, readonly string[]>();
  let refused: ReadonlySet<string> | undefined;
  let lastView: PhonesView | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  /** Since when this device knows each open connection. */
  let connectedAt = new Map<number, number>();
  /** How long a silence that is over has waited for those who just connected. */
  let waitedMs = 0;
  let lookedAt = 0;
  let isStarted = false;
  let isClosed = false;

  const teller = createNewsTeller<NewPhoneMessage>({
    ownIdentity: () => ports.ownIdentity(),
    connections: () => ports.connections(),
    provenIdentity: (conn) => ports.provenIdentity(conn),
    send: (conn, message) => ports.send(conn, message),
    newsFor: ({ identity }) => newsFor(identity),
    log: ports.log,
  });

  function view(): PhonesView {
    lastView ??= viewOf(all(), { computers });
    return lastView;
  }

  function deleteHeldUntil(identity: string): number | undefined {
    const until = noDeleteUntil(view(), { phone: identity });
    return until !== undefined && ports.now() < until ? until : undefined;
  }

  function whose(identity: string): Whose {
    // Nearly always: nobody lost a phone.
    if (all().length === 0) return ports.baseOf(identity);
    const known = answered.get(identity);
    if (known) return known;
    const base = ports.baseOf(identity);
    const stands = standsFor(view(), { identity, base });
    answered.set(identity, stands);
    return stands;
  }

  function phonesOf(person: string): string[] {
    const named = all().map(({ said }) => said.phone);
    const theirs = named.filter((phone) => {
      return whose(phone).person === person && !view().isRefused(phone);
    });
    return [...new Set([person, ...theirs])];
  }

  function phonesFor(identity: string): readonly string[] {
    if (all().length === 0) return [];
    const known = phonesAnswered.get(identity);
    if (known) return known;
    const own = ports.baseOf(identity).person;
    const phones = phonesOf(whose(identity).person).filter((phone) => {
      const state = stateOf(view(), { phone })?.state;
      return state === "followed" || (state === "waiting" && phone === own);
    });
    phonesAnswered.set(identity, phones);
    return phones;
  }

  function phonesThatBroke(identity: string): readonly string[] {
    if (all().length === 0) return [];
    const known = brokenAnswered.get(identity);
    if (known) return known;
    const phones = phonesOf(whose(identity).person).filter((phone) =>
      isReplacedAgain(view(), { phone }),
    );
    brokenAnswered.set(identity, phones);
    return phones;
  }

  function isLeftOut(computer: string): boolean {
    const base = ports.baseOf(computer);
    return base.person !== computer && !base.isShutOut && whose(computer).isShutOut;
  }

  function newsFor(identity: string): News<NewPhoneMessage>[] {
    const heard = all().filter(({ said }) => {
      return ports.mayHearAbout(identity, { person: whose(said.old).person });
    });
    return heard.map((naming) => {
      const message = { kind: "newPhone" as const, ...newsOf(naming) };
      return { about: naming.byComputer.text, version: versionOf(naming), message };
    });
  }

  function forgetAnswers(): void {
    answered.clear();
    phonesAnswered.clear();
    brokenAnswered.clear();
    refused = undefined;
    lastView = undefined;
  }

  /** False when the disk was full. */
  function save(phones: NewPhones, options: KeepOptions = {}): boolean {
    forgetAnswers();
    return kept.keep(phones, options) === undefined;
  }

  /** Whether somebody is connected, and all of them had the time to tell what they know, or others came for too long. */
  function isEverybodyHeard(): boolean {
    const now = ports.now();
    const open = ports.connections().map(({ conn }): [number, number] => {
      // A clock that was set back must not make the wait longer.
      return [conn, Math.min(connectedAt.get(conn) ?? now, now)];
    });
    const wasConnected = connectedAt.size > 0;
    connectedAt = new Map(open);
    const isQuiet = open.length > 0 && open.every(([, since]) => now - since >= HEAR_FIRST_MS);
    const end = nextSilenceEnds(view());
    const isWaiting = end !== undefined && end <= now;
    if (isQuiet || !isWaiting) waitedMs = 0;
    // A phone that slept looks again hours later: only as long as somebody can be new counts.
    else if (wasConnected) waitedMs += Math.min(Math.max(now - lookedAt, 0), HEAR_FIRST_MS);
    lookedAt = now;
    return isQuiet || (open.length > 0 && waitedMs >= HEAR_ALL_MS);
  }

  /** Whether that phone connected a moment ago, and proved that it is that phone. */
  function isJustHere(phone: string): boolean {
    const theirs = ports.connections().filter(({ identity, isProven }) => {
      return isProven && identity === phone;
    });
    return theirs.some(({ conn }) => {
      return ports.now() - (connectedAt.get(conn) ?? ports.now()) < HEAR_FIRST_MS;
    });
  }

  function settled(phones: NewPhones): NewPhones {
    const isHeard = isEverybodyHeard();
    const isConnected = connectedAt.size > 0;
    // This phone knows its own answer: once it was replaced, it may not act as before for a moment.
    function mayStillHear(old: string): boolean {
      return old !== ports.ownIdentity() && (!isHeard || isJustHere(old));
    }
    const isClose = (phone: string) => ports.isClose(phone);
    const now = ports.now();
    return settledPhones(phones, { computers, now, isConnected, mayStillHear, isClose });
  }

  /**
   * How long until those connected had their time. Never nothing: a timer can fire a moment early, and the
   * silence it was for is then decided soon after, not at the next slow look.
   */
  function untilHeard(): number {
    isEverybodyHeard();
    if (connectedAt.size === 0) return LOOK_AGAIN_MS;
    const newest = Math.max(...connectedAt.values());
    return Math.max(newest + HEAR_FIRST_MS - ports.now(), SOON_MS);
  }

  function lookLater(): void {
    clearTimeout(timer);
    timer = undefined;
    const end = isStarted ? nextSilenceEnds(view()) : undefined;
    if (end === undefined) return;
    const left = Math.min(end - ports.now(), MAX_TIMER_MS);
    timer = setTimeout(decide, Math.max(left, untilHeard()));
  }

  function changed(phones: NewPhones): void {
    for (const naming of phones) {
      const { phone, old } = naming.said;
      const isSilent = naming.followedAt !== undefined;
      const why = isAgreed(naming) ? "yes" : isSilent ? "silence" : "none";
      ports.log("newPhone.state", { phone: short(phone), old: short(old), followed: why });
    }
    ports.changed();
    teller.mayTellMore();
  }

  function isByTheirComputer(news: NewPhoneNews): boolean {
    const [naming] = hearNewPhone([], { news, verify: ports.verify });
    if (naming === undefined) return false;
    const { old, computer } = naming.said;
    return view().relationTo({ person: old, identity: computer }) !== "none";
  }

  /**
   * Whoever found a phone cannot make it somebody else's new one: not one this device follows already, nor one
   * it knows with computers of its own. One it only met first, in an album, can be new.
   */
  function isMadeUp(news: NewPhoneNews): boolean {
    const [naming] = hearNewPhone([], { news, verify: ports.verify });
    if (naming === undefined) return true;
    const { phone, old, computer } = naming.said;
    const before = all().filter(({ said }) => said.phone === phone);
    // It can be named once more, by another computer.
    if (before.length > 0) return before.some((each) => each.said.old !== old && isFollowed(each));
    if (phone === ports.ownIdentity()) return true;
    const isListed = computers.isOnList({ person: phone, identity: computer });
    return ports.isPerson(phone) && computers.hasList(phone) && !isListed;
  }

  /** The lists of computers can come after the naming that needs them. */
  function hearEarly(): void {
    const known = early.filter(({ news }) => isByTheirComputer(news));
    if (known.length === 0) return;
    early = early.filter((each) => !known.includes(each));
    for (const { news } of known) if (!isMadeUp(news)) put(news);
  }

  /** One sender cannot push out what the others said. */
  function keepEarly(news: NewPhoneNews, options: HearOptions): void {
    const { sender } = options;
    const theirs = early.filter((each) => each.sender === sender);
    const [oldest] = theirs.length >= MAX_EARLY_PER_SENDER ? theirs : [];
    early = [...early.filter((each) => each !== oldest), { sender, news }].slice(-MAX_EARLY);
  }

  function decide(): void {
    forgetAnswers();
    if (!isStarted) return;
    hearEarly();
    const before = all();
    const after = settled(before);
    if (after !== before) {
      save(after);
      changed(after);
    }
    lookLater();
  }

  /** Somebody may have connected, and only then a silence that is over counts: do not wait for the slow timer. */
  function decideIfOver(): void {
    if (!isStarted || all().length === 0) return;
    const known = connectedAt;
    const isHeard = isEverybodyHeard();
    const end = nextSilenceEnds(view());
    if (end === undefined || end > ports.now()) return;
    const isSomebodyNew = [...connectedAt.keys()].some((conn) => !known.has(conn));
    if (isHeard || isSomebodyNew) decide();
  }

  /** False when it is not on the disk. */
  function put(news: NewPhoneNews, options: KeepOptions = {}): boolean {
    // A message can still be on its way while the files are closed.
    if (isClosed) return false;
    const before = all();
    const heard = hearNewPhone(before, { news, verify: ports.verify });
    if (heard === before) {
      // Said again since the disk was full: there can be space now.
      const isThere = before.some((each) => each.byComputer.text === news.byComputer.text);
      return isThere && (kept.isSaved() || save(before, options));
    }
    const known = new Set(before.map(({ byComputer }) => byComputer.text));
    const isMadeUpCounter = heard.some(({ said, byComputer }) => {
      return !known.has(byComputer.text) && said.counter > ports.now() + MAX_COUNTER_AHEAD_MS;
    });
    if (isMadeUpCounter) return false;
    const after = isStarted ? settled(heard) : heard;
    const isSaved = save(after, options);
    if (!isSaved && options.mustSave) return false;
    changed(after);
    lookLater();
    return isSaved;
  }

  return {
    start() {
      isStarted = true;
      decide();
      teller.mayTellMore();
    },
    all,
    whose,
    phoneNow: (identity) => phoneNow(view(), { phone: identity }),
    stateOf: (phone) => stateOf(view(), { phone }),
    saidYes: (old) => saidYes(view(), { phone: old }),
    relationTo: (options) => view().relationTo(options),
    listedBy: (phone) => view().listedBy(phone),
    phonesOf,
    phonesFor,
    phonesThatBroke,
    replacedBy: (phone) => phonesReplacedBy(view(), { phone }),
    isLeftOut,
    newsBefore: (phone) => namingsBefore(view(), { phone }).map(newsOf),
    refused() {
      refused ??= refusedPhones(view());
      return refused;
    },
    questions: () => questionsFor(view(), { phone: ports.ownIdentity() }),
    deleteHeldUntil,
    mayNotDelete: (identity) => deleteHeldUntil(identity) !== undefined,
    async answer(options) {
      const { phone, answer } = options;
      const naming = all().find(({ said }) => said.phone === phone);
      if (naming === undefined) return "unknown";
      const { byComputer, byPhone } = naming;
      const text = { v: 1, from: ports.ownIdentity(), phone, answer } as const;
      const [error, signed] = await writePhoneAnswer(ports.sign, text);
      if (error) {
        ports.log("error", { where: "newPhone.answer", err: String(error) });
        return "notSaved";
      }
      const isSaved = put({ byComputer, byPhone, answers: [signed] });
      return isSaved ? undefined : "notSaved";
    },
    put,
    hear(message, options) {
      const { byComputer, byPhone, answers } = message;
      const news = { byComputer, byPhone, answers };
      if (isMadeUp(news)) return;
      if (isByTheirComputer(news)) put(news);
      else keepEarly(news, options);
    },
    mayDecide: decide,
    mayTellMore() {
      decideIfOver();
      teller.mayTellMore();
    },
    close() {
      isClosed = true;
      isStarted = false;
      clearTimeout(timer);
      teller.close();
    },
  };
}
