/**
 * Tells phones and computers which new phone takes the place of which, and lets this device decide whom it
 * follows. Rules in new-phones.ts; photo-store keeps the connections and albums. Decision in
 * docs/adr/0011-a-lost-phone.md.
 */
import type { Whose } from "../devices/known-devices";
import { type Connected, createNewsTeller, type News } from "../devices/news-teller";
import type { KeptJsonFile } from "../kept-json-file";
import type { FriendMessage, NewPhoneNews } from "../membership/records";
import { type P2pLog, short } from "../p2p-log";
import type { DriveStore } from "../ports/drive-store";
import { writePhoneAnswer } from "./new-phone-texts";
import {
  hearNewPhone,
  type NewPhone,
  type NewPhones,
  newsOf,
  nextSilenceEnds,
  noDeleteUntil,
  type PhoneComputers,
  phoneNow,
  questionsFor,
  settledPhones,
  standsFor,
} from "./new-phones";

/** How often a device that waits for nothing else looks whether it is connected, to take a silence for a yes. */
export const LOOK_AGAIN_MS = 60_000;
/** The oldest goes first. */
const MAX_EARLY = 50;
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
  connections(): Connected[];
  provenIdentity(conn: number): Promise<string | undefined>;
  send(conn: number, message: NewPhoneMessage): boolean;
  kept: KeptJsonFile<NewPhones>;
  computers: PhoneComputers;
  /** Whose device it is by the lists of computers alone. */
  baseOf(identity: string): Whose;
  /** Whether the device at the other end may hear about the person. */
  mayHearAbout(identity: string, options: AboutOptions): boolean;
  /** Who stands for whom changed, or a new phone was named. */
  changed(): void;
  now(): number;
  log: P2pLog;
}

interface PutOptions {
  /** With it, what a full disk did not take does not count. */
  mustSave?: boolean;
}

interface AnswerOptions {
  phone: string;
  answer: "yes" | "no";
}

export interface NewPhoneMessages {
  start(): void;
  all(): NewPhones;
  /** Whose device it is, with the new phones. */
  whose(identity: string): Whose;
  /** The phone that speaks for the person now. */
  phoneNow(identity: string): string;
  /** New phones this phone may say no to, and has not answered yet. */
  questions(): NewPhone[];
  /** Whether nothing that phone says may make this device delete anything yet. */
  mayNotDelete(identity: string): boolean;
  /** This phone says whether the new phone is its person's. An error word when that is not saved. */
  answer(options: AnswerOptions): Promise<"notSaved" | "unknown" | undefined>;
  /** Takes in what this device signed itself. False when it is not on the disk. */
  put(news: NewPhoneNews, options?: PutOptions): boolean;
  hear(message: NewPhoneMessage): void;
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
  const { kept, computers } = ports;
  /** What a full disk did not take: it counts all the same, and is saved with the next change. */
  let unsaved: NewPhones | undefined;
  /** Namings by computers this device does not know as that person's, but may a moment later. */
  let early: NewPhoneNews[] = [];
  /** Whose each device is, until something changes. */
  const answered = new Map<string, Whose>();
  let timer: ReturnType<typeof setTimeout> | undefined;
  let isStarted = false;

  const teller = createNewsTeller<NewPhoneMessage>({
    ownIdentity: () => ports.ownIdentity(),
    connections: () => ports.connections(),
    provenIdentity: (conn) => ports.provenIdentity(conn),
    send: (conn, message) => ports.send(conn, message),
    newsFor: ({ identity }) => newsFor(identity),
    log: ports.log,
  });

  function all(): NewPhones {
    return unsaved ?? kept.load();
  }

  function whose(identity: string): Whose {
    const phones = all();
    // Nearly always: nobody lost a phone.
    if (phones.length === 0) return ports.baseOf(identity);
    const known = answered.get(identity);
    if (known) return known;
    const base = ports.baseOf(identity);
    const stands = standsFor(phones, { identity, base, computers });
    answered.set(identity, stands);
    return stands;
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

  /** False when the disk was full. */
  function save(phones: NewPhones, options: PutOptions = {}): boolean {
    answered.clear();
    try {
      kept.save(phones);
      unsaved = undefined;
      return true;
    } catch (error: unknown) {
      if (!options.mustSave) unsaved = phones;
      ports.log("error", { where: "newPhone.save", err: String(error) });
      return false;
    }
  }

  function settled(phones: NewPhones): NewPhones {
    const isConnected = ports.connections().length > 0;
    return settledPhones(phones, { computers, now: ports.now(), isConnected });
  }

  function lookLater(): void {
    clearTimeout(timer);
    timer = undefined;
    const end = isStarted ? nextSilenceEnds(all(), { computers }) : undefined;
    if (end === undefined) return;
    const left = Math.min(end - ports.now(), MAX_TIMER_MS);
    timer = setTimeout(decide, Math.max(left, LOOK_AGAIN_MS));
  }

  function changed(phones: NewPhones): void {
    for (const { said, followed } of phones) {
      const { phone, old } = said;
      const why = followed?.why ?? "none";
      ports.log("newPhone.state", { phone: short(phone), old: short(old), followed: why });
    }
    ports.changed();
    teller.mayTellMore();
  }

  function isByTheirComputer(news: NewPhoneNews): boolean {
    const [naming] = hearNewPhone([], { news, verify: ports.verify });
    if (naming === undefined) return false;
    const { old, computer } = naming.said;
    return computers.relationTo({ person: old, identity: computer }) !== "none";
  }

  /** The lists of computers can come after the naming that needs them. */
  function hearEarly(): void {
    const known = early.filter(isByTheirComputer);
    if (known.length === 0) return;
    early = early.filter((news) => !known.includes(news));
    for (const news of known) put(news);
  }

  function decide(): void {
    answered.clear();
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

  /** False when it is not on the disk. */
  function put(news: NewPhoneNews, options: PutOptions = {}): boolean {
    const before = all();
    const heard = hearNewPhone(before, { news, verify: ports.verify });
    if (heard === before) return unsaved === undefined;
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
    phoneNow: (identity) => phoneNow(all(), { identity, computers }),
    questions: () => questionsFor(all(), { identity: ports.ownIdentity(), computers }),
    mayNotDelete(identity) {
      const until = noDeleteUntil(all(), { identity, computers });
      return until !== undefined && ports.now() < until;
    },
    async answer(options) {
      const { phone, answer } = options;
      const naming = all().find(({ said }) => said.phone === phone);
      if (naming === undefined) return "unknown";
      const text = { v: 1, from: ports.ownIdentity(), phone, answer } as const;
      const [error, signed] = await writePhoneAnswer(ports.sign, text);
      if (error) {
        ports.log("error", { where: "newPhone.answer", err: String(error) });
        return "notSaved";
      }
      // A phone can be named more than once: the answer is about the phone.
      const about = all().filter(({ said }) => said.phone === phone);
      const areSaved = about.map((each) => {
        const { byComputer, byPhone, answers } = newsOf(each);
        return put({ byComputer, byPhone, answers: [...answers, signed] });
      });
      return areSaved.includes(false) ? "notSaved" : undefined;
    },
    put,
    hear(message) {
      const { byComputer, byPhone, answers } = message;
      const news = { byComputer, byPhone, answers };
      if (isByTheirComputer(news)) put(news);
      else early = [...early, news].slice(-MAX_EARLY);
    },
    mayDecide: decide,
    mayTellMore: () => teller.mayTellMore(),
    close() {
      isStarted = false;
      clearTimeout(timer);
      teller.close();
    },
  };
}
