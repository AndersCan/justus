/**
 * Which phone stands for which: a new phone that a person's computer named takes the place of the old one,
 * unless the old one says no. Pure: every change gives a new value, and news that says nothing new gives back
 * the same. Each device decides by itself. Decision in docs/adr/0011-a-lost-phone.md.
 */
import type { Whose } from "../devices/known-devices";
import {
  groupsOf,
  isAgreed,
  type NewPhone,
  newestFirst,
  type NewPhones,
  strongestFirst,
} from "./namings";

const HOUR_MS = 60 * 60_000;
/** How long a device waits for a no before it takes silence for a yes. */
export const SILENCE_MS = 24 * HOUR_MS;
/** How long after a silence nothing the new phone says makes a device delete anything. */
export const NO_DELETE_MS = 30 * 24 * HOUR_MS;
interface RelationOptions {
  person: string;
  identity: string;
}

/** What this device knows of computers. The rules are in known-devices.ts. */
export interface PhoneComputers {
  /** Whether the device is a computer on the newest list of that phone, or one it shut out. */
  relationTo(options: RelationOptions): "computer" | "shutOut" | "none";
}

interface SettleOptions {
  computers: PhoneComputers;
  now: number;
  /** Whether this device is connected to anybody: a no could reach it. */
  isConnected: boolean;
}

interface ComputerOptions {
  computers: PhoneComputers;
}

interface IdentityOptions extends ComputerOptions {
  identity: string;
}

interface StandOptions extends IdentityOptions {
  /** Whose device it is by the lists of computers alone. */
  base: Whose;
}

interface LinkOptions extends ComputerOptions {
  all: NewPhones;
}

type Refusal = {
  isRefused: boolean;
  /** The phones whose no counts. */
  mayRefuse: string[];
};

/**
 * Of what one computer named for one phone, which were refused, and who may refuse each: the old phone, and
 * those the computer named before that nobody refused. By the text of the naming.
 */
function refusalsIn(line: NewPhones, options: ComputerOptions): [string, Refusal][] {
  const { computers } = options;
  const sorted = line.toSorted((one, two) => one.said.counter - two.said.counter);
  const passed: NewPhone[] = [];
  return sorted.map((naming) => {
    const { said, answers, byComputer } = naming;
    const earlier = passed.filter((each) => each.said.counter < said.counter);
    const mayRefuse = [said.old, ...earlier.map((each) => each.said.phone)];
    const isRefused = mayRefuse.some((phone) => {
      const saidNo = answers.some((each) => each.said.from === phone && each.said.answer === "no");
      const relation = computers.relationTo({ person: phone, identity: said.computer });
      return saidNo || relation === "shutOut";
    });
    if (!isRefused) passed.push(naming);
    return [byComputer.text, { isRefused, mayRefuse }];
  });
}

/** Whether the computer may name a phone for the old one, and the new one is no computer of theirs. */
function isTheirs(naming: NewPhone, options: LinkOptions): boolean {
  const { old, phone, computer } = naming.said;
  const { computers } = options;
  if (computers.relationTo({ person: old, identity: phone }) !== "none") return false;
  return computers.relationTo({ person: old, identity: computer }) !== "none";
}

type Line = {
  /** The one this device follows now. */
  next: NewPhone | undefined;
  /** Those silence may let in after it. */
  waiting: NewPhone[];
  /** By the text of the naming. */
  refusals: ReadonlyMap<string, Refusal>;
};

interface PhoneOptions extends LinkOptions {
  old: string;
}

/** What may take the place of the phone. */
function lineAfter(options: PhoneOptions): Line {
  const { all, old, computers } = options;
  const theirs = all.filter((each) => each.said.old === old && isTheirs(each, options));
  const lines = groupsOf(theirs, { keyOf: ({ said }) => said.computer });
  const refusals = new Map(lines.flatMap((line) => refusalsIn(line, { computers })));
  const standing = theirs.filter(({ byComputer: { text } }) => !refusals.get(text)?.isRefused);
  const [strongest] = standing.toSorted(strongestFirst);
  // Who has the old phone decided it, whatever silence said to others.
  if (strongest && isAgreed(strongest)) return { next: strongest, waiting: [], refusals };
  const next = strongest?.followedAt === undefined ? undefined : strongest;
  const waiting = standing.filter(({ said, followedAt }) => {
    if (followedAt !== undefined) return false;
    const isNewest = standing.every((each) => {
      return each.said.computer !== said.computer || each.said.counter <= said.counter;
    });
    // Another computer names nobody any more once one is followed.
    const isLater = said.computer === next?.said.computer && said.counter > next.said.counter;
    return isNewest && (next === undefined || isLater);
  });
  const open = waiting.filter(({ said }) => {
    // Who joins later hears of a computer that was stolen since together with the phone that shut it out.
    return !waiting.some((each) => {
      return (
        computers.relationTo({ person: each.said.phone, identity: said.computer }) === "shutOut"
      );
    });
  });
  return { next, waiting: open, refusals };
}

/** Whether silence can decide: two computers may name the same phone, but not two phones. */
function isOnePhone(waiting: NewPhones): boolean {
  return new Set(waiting.map(({ said }) => said.phone)).size === 1;
}

interface DecideOptions extends SettleOptions {
  line: Line;
}

function decided(naming: NewPhone, options: DecideOptions): NewPhone {
  const { line, now, isConnected } = options;
  // A clock that was set back must not make the wait longer.
  const heardAt = Math.min(naming.heardAt ?? now, now);
  const isOver = now - heardAt >= SILENCE_MS;
  const isSilent = isOver && isConnected && isOnePhone(line.waiting);
  if (isSilent) {
    return { ...naming, heardAt, followedAt: now };
  }
  return heardAt === naming.heardAt ? naming : { ...naming, heardAt };
}

/** Follows whom it is time to follow, and nobody any more who was refused since. */
export function settledPhones(all: NewPhones, options: SettleOptions): NewPhones {
  const { computers } = options;
  const lines = new Map<string, Line>();
  for (const { said } of all) {
    if (!lines.has(said.old)) lines.set(said.old, lineAfter({ all, computers, old: said.old }));
  }
  const after = all.map((each) => {
    const line = lines.get(each.said.old);
    if (line?.refusals.get(each.byComputer.text)?.isRefused) {
      if (each.followedAt === undefined && each.heardAt === undefined) return each;
      const { followedAt: _followed, heardAt: _heard, ...others } = each;
      return others;
    }
    return line?.waiting.includes(each) ? decided(each, { ...options, line }) : each;
  });
  return after.every((each, index) => each === all[index]) ? all : after;
}

/** When the next silence is over; undefined when this device waits for none. */
export function nextSilenceEnds(all: NewPhones, options: ComputerOptions): number | undefined {
  const { computers } = options;
  const olds = [...new Set(all.map(({ said }) => said.old))];
  const ends = olds.flatMap((old) => {
    const { waiting } = lineAfter({ all, computers, old });
    if (!isOnePhone(waiting)) return [];
    return waiting.flatMap(({ heardAt }) => (heardAt === undefined ? [] : [heardAt + SILENCE_MS]));
  });
  return ends.length === 0 ? undefined : Math.min(...ends);
}

/** The phone that speaks for the person now, whichever of their phones is named. */
export function phoneNow(all: NewPhones, options: IdentityOptions): string {
  const { identity, computers } = options;
  const seen = new Set<string>();
  let phone = identity;
  while (!seen.has(phone)) {
    seen.add(phone);
    phone = lineAfter({ all, computers, old: phone }).next?.said.phone ?? phone;
  }
  return phone;
}

type Place = { naming: NewPhone; isOut: boolean };

/** The naming the phone came by. `isOut`: it was refused, or another one was named after it. */
function placeOf(options: IdentityOptions & LinkOptions): Place | undefined {
  const { all, identity } = options;
  const places = all
    .filter((each) => each.said.phone === identity && isTheirs(each, options))
    .toSorted(newestFirst)
    .map((naming) => {
      const { next, waiting } = lineAfter({ ...options, old: naming.said.old });
      return { naming, isOut: naming !== next && !waiting.includes(naming) };
    });
  return places.find(({ isOut }) => !isOut) ?? places[0];
}

/** "waiting": the old phone can still say no. "out": it did, or another phone came in. */
export type PhoneState = { state: "waiting" | "followed" | "out"; endsAt?: number };

/** How far this device is with a phone that was named. `endsAt` is unset while two phones are named, as silence decides for neither then. */
export function stateOf(all: NewPhones, options: IdentityOptions): PhoneState | undefined {
  const { computers } = options;
  const place = placeOf({ ...options, all });
  if (place === undefined) return undefined;
  if (place.isOut) return { state: "out" };
  const { next, waiting } = lineAfter({ all, computers, old: place.naming.said.old });
  if (place.naming === next) return { state: "followed" };
  const { heardAt } = place.naming;
  const isEnding = heardAt !== undefined && isOnePhone(waiting);
  return { state: "waiting", ...(isEnding ? { endsAt: heardAt + SILENCE_MS } : {}) };
}

/** Whose device it is, with the new phones: one stands for the phone it replaces, up to the person's first. The replaced one is shut out. */
export function standsFor(all: NewPhones, options: StandOptions): Whose {
  const { identity, base, computers } = options;
  let { isShutOut } = base;
  const isReplaced = phoneNow(all, { identity, computers }) !== identity;
  // A computer has no phone after it: it goes on as the person's.
  if (base.person === identity && isReplaced) isShutOut = true;
  let { person } = base;
  const seen = new Set<string>();
  while (!seen.has(person)) {
    seen.add(person);
    const place = placeOf({ all, computers, identity: person });
    if (place === undefined) break;
    isShutOut ||= place.isOut;
    person = place.naming.said.old;
  }
  return { person, isShutOut };
}

/** New phones that were refused, or replaced by another one: nobody listens to them. */
export function phonesOut(all: NewPhones, options: ComputerOptions): Set<string> {
  const { computers } = options;
  const phones = new Set(all.map(({ said }) => said.phone));
  const out = [...phones].filter((identity) => {
    const base = { person: identity, isShutOut: false };
    return standsFor(all, { identity, base, computers }).isShutOut;
  });
  return new Set(out);
}

/** New phones this phone may say no to, and has not answered yet. Each phone once. */
export function questionsFor(all: NewPhones, options: IdentityOptions): NewPhone[] {
  const { identity, computers } = options;
  const phones = new Map<string, NewPhone>();
  for (const naming of all) {
    const { next, waiting, refusals } = lineAfter({ all, computers, old: naming.said.old });
    const isOpen = naming === next || waiting.includes(naming);
    const isAsked = refusals.get(naming.byComputer.text)?.mayRefuse.includes(identity) ?? false;
    const isAnswered = naming.answers.some(({ said }) => said.from === identity);
    const isQuestion = isOpen && isAsked && !isAnswered;
    if (isQuestion) phones.set(naming.said.phone, naming);
  }
  return [...phones.values()];
}

/**
 * Until when nothing that phone says may make this device delete anything; undefined when it may. For good
 * while this device does not follow it.
 */
export function noDeleteUntil(all: NewPhones, options: IdentityOptions): number | undefined {
  const { computers } = options;
  const ends: number[] = [];
  const seen = new Set<string>();
  let { identity } = options;
  while (!seen.has(identity)) {
    seen.add(identity);
    const place = placeOf({ all, computers, identity });
    if (place === undefined) break;
    const { naming } = place;
    const { next } = lineAfter({ all, computers, old: naming.said.old });
    if (next?.said.phone !== identity) return Infinity;
    if (!isAgreed(next)) ends.push((next.followedAt ?? Infinity) + NO_DELETE_MS);
    identity = naming.said.old;
  }
  return ends.length === 0 ? undefined : Math.max(...ends);
}

/** The counter for the next phone this computer names. */
export function nextNamingCounter(
  all: NewPhones,
  options: Pick<IdentityOptions, "identity">,
): number {
  const named = all.filter(({ said }) => said.computer === options.identity);
  return Math.max(0, ...named.map(({ said }) => said.counter)) + 1;
}
