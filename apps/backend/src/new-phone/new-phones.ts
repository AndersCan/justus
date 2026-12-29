/**
 * Which phone stands for which: a new phone that a person's computer named takes the place of the old one,
 * unless the old one says no. Pure: worked out from what this device heard (namings.ts), and each device
 * decides by itself. Decision in docs/adr/0011-a-lost-phone.md.
 */
import type { Whose } from "../devices/known-devices";
import {
  isFollowed,
  groupsOf,
  isAgreed,
  MAX_NAMINGS,
  type NewPhone,
  type NewPhones,
  newestFirst,
  saidNo,
} from "./namings";

const HOUR_MS = 60 * 60_000;
/** How long a device waits for a no before it takes silence for a yes. */
export const SILENCE_MS = 24 * HOUR_MS;
/** How long after a silence nothing the new phone says makes a device delete anything. */
export const NO_DELETE_MS = 30 * 24 * HOUR_MS;
/** Of one person: a phone can be named for a new phone, and so on. */
const MAX_OF_PERSON = 64;
const MAX_ALL_NAMINGS = 1000;

interface RelationOptions {
  person: string;
  identity: string;
}

type Relation = "computer" | "shutOut" | "none";

/** What this device knows of computers. The rules are in known-devices.ts. */
export interface PhoneComputers {
  /** Whether the device is a computer on the newest list of that phone, or one it shut out. */
  relationTo(options: RelationOptions): Relation;
  /** Whether that phone ever signed a list. */
  hasList(phone: string): boolean;
  /** Whether the device is on that phone's newest list, also before it gave the phone its word. */
  isOnList(options: RelationOptions): boolean;
  /** Whether that phone ever shut the device out, also before the device gave it a word. */
  isShutOutBy(options: RelationOptions): boolean;
}

interface ViewOptions {
  computers: PhoneComputers;
}

interface PhoneOptions {
  phone: string;
}

type Line = {
  /** The one this device follows now. */
  next?: NewPhone;
  /** Those silence may let in after it. */
  waiting: readonly NewPhone[];
  /** While two phones are named silence decides for neither, nor for a computer that names one after the other. */
  canSilenceDecide: boolean;
};

/** What this device knows of new phones and computers at one moment. Everything is worked out once. */
export interface PhonesView {
  all: NewPhones;
  /** What may take the place of the phone. */
  lineAfter(old: string): Line;
  /** The naming the phone came by. */
  namingOf(phone: string): NewPhone | undefined;
  /** What the phone, or the one it replaced while its own list does not count yet, says of a computer. */
  relationTo(options: RelationOptions): Relation;
  /** That phone, or the one it replaced while its own list does not count yet: whose list of computers counts for it. */
  listedBy(phone: string): string;
  /** Whether nobody listens to the phone: the old one said no, or yes to another one. Also those named for it. */
  isRefused(phone: string): boolean;
  /** Whether a computer of that phone is still the person's: a phone that took its place since has it on its list too. */
  isKept(options: RelationOptions): boolean;
}

/** A value for each phone, worked out once. A circle ends at `whileBusy`. */
function oncePerPhone<Answer>(
  answerFor: (phone: string) => Answer,
  options: { whileBusy: Answer },
) {
  const answers = new Map<string, Answer>();
  return (phone: string): Answer => {
    const known = answers.get(phone);
    if (known !== undefined) return known;
    answers.set(phone, options.whileBusy);
    const answer = answerFor(phone);
    answers.set(phone, answer);
    return answer;
  };
}

const NOTHING_AFTER: Line = { waiting: [], canSilenceDecide: false };

export function viewOf(all: NewPhones, options: ViewOptions): PhonesView {
  const { computers } = options;
  const byOld = new Map(groupsOf(all, { keyOf: ({ said }) => said.old }).map(oldOfGroup));
  const byPhone = new Map(groupsOf(all, { keyOf: ({ said }) => said.phone }).map(phoneOfGroup));

  function oldOfGroup(group: NewPhone[]): [string, NewPhone[]] {
    return [group[0]?.said.old ?? "", group];
  }

  function phoneOfGroup(group: NewPhone[]): [string, NewPhone[]] {
    return [group[0]?.said.phone ?? "", group];
  }

  /** A phone agrees to be the new one of one person, once. One that did so twice is nobody's. */
  function isForTwo(phone: string): boolean {
    const namings = byPhone.get(phone) ?? [];
    return namings.some(({ said }) => said.old !== namings[0]?.said.old);
  }

  /**
   * Whether the phone's own list counts: a new phone's does once it says something of the computer that named
   * it. Before, it says only what the phone added while it waited.
   */
  function hasListThatCounts(phone: string): boolean {
    if (!computers.hasList(phone)) return false;
    const namings = byPhone.get(phone) ?? [];
    const isSaid = namings.some(({ said }) => {
      const about = { person: phone, identity: said.computer };
      return computers.isOnList(about) || computers.isShutOutBy(about);
    });
    return namings.length === 0 || isSaid;
  }

  /** A new phone that broke before it took the computers over can be replaced too. */
  function listedBy(phone: string): string {
    const seen = new Set<string>();
    let person = phone;
    while (!hasListThatCounts(person) && !seen.has(person)) {
      seen.add(person);
      person = byPhone.get(person)?.[0]?.said.old ?? person;
    }
    return person;
  }

  function relationTo(asked: RelationOptions): Relation {
    const { person, identity } = asked;
    return computers.relationTo({ person: listedBy(person), identity });
  }

  /** Whether the computer may name a phone for the old one, and the new one is no computer of theirs. */
  function isTheirs(naming: NewPhone): boolean {
    const { old, phone, computer, counter } = naming.said;
    if (relationTo({ person: old, identity: phone }) !== "none") return false;
    // Lost before it was named: whoever found it cannot make it, and all that stands for it, somebody else's.
    const isLost = (byOld.get(phone) ?? []).some((each) => {
      return each.said.counter <= counter && all.indexOf(each) < all.indexOf(naming);
    });
    if (isLost) return false;
    return relationTo({ person: old, identity: computer }) !== "none";
  }

  /** The old phone said no, or shut out the computer that named the new one. */
  function isNamingRefused(naming: NewPhone): boolean {
    const { old, phone, computer } = naming.said;
    const isOut = relationTo({ person: old, identity: computer }) === "shutOut";
    return isOut || saidNo(naming, { phone: old }) || isForTwo(phone);
  }

  /** The phone says no to a naming by the computer it was named by too. */
  function isAgainst(naming: NewPhone, asked: PhoneOptions): boolean {
    const { phone } = asked;
    const { computer } = naming.said;
    if (phone === naming.said.phone) return false;
    if (saidNo(naming, { phone })) return true;
    // Its word is not needed: it signed the naming.
    return computers.isShutOutBy({ person: phone, identity: computer });
  }

  /**
   * The one that silence let in last, unless one of the same computer that this device heard of before says no.
   * One it heard of later can be made up by whoever stole the computer.
   */
  function followedIn(standing: NewPhones): NewPhone | undefined {
    const passed: NewPhone[] = [];
    for (const each of standing) {
      const earlier = passed.filter(({ said }) => said.computer === each.said.computer);
      if (!earlier.some(({ said }) => isAgainst(each, { phone: said.phone }))) passed.push(each);
    }
    const followed = passed.filter(({ followedAt }) => followedAt !== undefined);
    return followed.toSorted(firstFollowedFirst).at(-1);
  }

  /** Of what one computer named, what counts: the newest, and an earlier phone that says no to it. */
  function waitingIn(line: NewPhones, after: Pick<Line, "next">): NewPhone[] {
    const { next } = after;
    const counter = Math.max(...line.map(({ said }) => said.counter));
    const newest = line.filter(({ said }) => said.counter === counter);
    if (next === undefined) {
      const against = line.filter((each) => {
        return newest.some((naming) => isAgainst(naming, { phone: each.said.phone }));
      });
      return [...new Set([...newest, ...against])];
    }
    // Another computer names nobody any more once one is followed.
    if (line[0]?.said.computer !== next.said.computer) return [];
    return newest.filter((naming) => {
      const isLater = naming.followedAt === undefined && naming.said.counter > next.said.counter;
      return isLater && !isAgainst(naming, { phone: next.said.phone });
    });
  }

  function worked(old: string): Line {
    const theirs = (byOld.get(old) ?? []).filter(isTheirs);
    const standing = theirs.filter((each) => !isNamingRefused(each));
    // Who has the old phone decided it, whatever silence said to others.
    const [agreed] = standing.filter(isAgreed).toSorted(newestFirst);
    if (agreed) return { next: agreed, waiting: [], canSilenceDecide: false };
    const next = followedIn(standing);
    const lines = groupsOf(standing, { keyOf: ({ said }) => said.computer });
    const named = lines.flatMap((line) => waitingIn(line, { next }));
    const waiting = named.filter(({ said }) => {
      // Who joins later hears of a computer that was stolen since together with the phone that shut it out.
      return !named.some((each) => {
        const { phone, computer } = each.said;
        const isOther = computer !== said.computer;
        const about = { person: phone, identity: said.computer };
        return isOther && computers.relationTo(about) === "shutOut";
      });
    });
    const phones = new Set(waiting.map(({ said }) => said.phone));
    // What a computer that names so many said before is not all here.
    const isFlooded = waiting.some(({ said }) => {
      return theirs.filter((each) => each.said.computer === said.computer).length >= MAX_NAMINGS;
    });
    return { next, waiting, canSilenceDecide: phones.size === 1 && !isFlooded };
  }

  const lineAfter = oncePerPhone(worked, { whileBusy: NOTHING_AFTER });

  function namingOf(phone: string): NewPhone | undefined {
    const namings = (byPhone.get(phone) ?? []).filter(isTheirs).toSorted(newestFirst);
    const standing = namings.find((naming) => {
      const { next, waiting } = lineAfter(naming.said.old);
      return naming === next || waiting.includes(naming);
    });
    return standing ?? namings[0];
  }

  const isRefused: PhonesView["isRefused"] = oncePerPhone(
    (phone): boolean => {
      const naming = namingOf(phone);
      if (naming === undefined) return false;
      const { next } = lineAfter(naming.said.old);
      const isAnother = next !== undefined && next.said.phone !== phone;
      const isStopped =
        isAnother && (isAgreed(next) || isAgainst(naming, { phone: next.said.phone }));
      return isNamingRefused(naming) || isStopped || isRefused(naming.said.old);
    },
    { whileBusy: false },
  );

  /** The phone, or the one it was named for when it, or one before it, is out: another one came in for that. */
  function standingBefore(phone: string): string {
    const seen = new Set<string>();
    let standing = phone;
    let naming = namingOf(phone);
    while (naming !== undefined && !seen.has(naming.said.phone)) {
      const { phone: named, old } = naming.said;
      seen.add(named);
      if (stateOf({ lineAfter, namingOf }, { phone: named })?.state === "out") standing = old;
      naming = namingOf(old);
    }
    return standing;
  }

  /** Whoever has a phone that was replaced, or did not come in, could else go on adding computers. */
  function isKept(asked: RelationOptions): boolean {
    const { person, identity } = asked;
    const standing = standingBefore(person);
    const lister = listedBy(lastInLine(lineAfter, { phone: standing }));
    const isTheirList = standing === person && lister === listedBy(person);
    return isTheirList || computers.isOnList({ person: lister, identity });
  }

  return { all, lineAfter, namingOf, relationTo, listedBy, isRefused, isKept };
}

function firstFollowedFirst(one: NewPhone, two: NewPhone): number {
  return (one.followedAt ?? 0) - (two.followedAt ?? 0) || newestFirst(two, one);
}

interface SettleOptions extends ViewOptions {
  now: number;
  /** Whether this device is connected to anybody: a no could reach it. */
  isConnected: boolean;
  /** Whether a no of that phone can still be on its way. */
  mayStillHear?(old: string): boolean;
  /** Whether that is this device's person or a friend: their namings stay when there are too many. */
  isClose(phone: string): boolean;
}

/** Follows whom it is time to follow, and nobody any more who was refused since. */
export function settledPhones(all: NewPhones, options: SettleOptions): NewPhones {
  const { now, isConnected } = options;
  const view = viewOf(all, options);
  const after = all.map((naming) => {
    const { followedAt, heardAt, ...others } = naming;
    const { waiting, canSilenceDecide } = view.lineAfter(naming.said.old);
    if (view.isRefused(naming.said.phone)) {
      const isUntouched = followedAt === undefined && heardAt === undefined;
      return isUntouched ? naming : others;
    }
    // A clock that ran ahead must not put it after those that come now.
    if (followedAt !== undefined && followedAt > now) return { ...naming, followedAt: now };
    if (!waiting.includes(naming)) return naming;
    // A clock that was set back must not make the wait longer.
    const heard = Math.min(heardAt ?? now, now);
    const isHeard = isConnected && !options.mayStillHear?.(naming.said.old);
    const isOver = isHeard && now - heard >= SILENCE_MS;
    if (isOver && canSilenceDecide) return { ...naming, heardAt: heard, followedAt: now };
    return heard === heardAt ? naming : { ...naming, heardAt: heard };
  });
  const isSame = after.every((each, index) => each === all[index]);
  return withoutTooMany(isSame ? view : viewOf(after, options), options);
}

type Placed = {
  naming: NewPhone;
  /** The person's first phone. */
  first: string;
  /** How many of their phones were replaced before. */
  depth: number;
  /** It is named for a phone that was refused, or that another one came in for. */
  isOut: boolean;
};

interface PlacedOptions {
  naming: NewPhone;
}

function placedIn(view: PhonesView, options: PlacedOptions): Placed {
  const { naming } = options;
  const seen = new Set<string>();
  let first = naming.said.old;
  while (!seen.has(first)) {
    seen.add(first);
    first = view.namingOf(first)?.said.old ?? first;
  }
  const isOut = stateOf(view, { phone: naming.said.old })?.state === "out";
  return { naming, first, depth: seen.size, isOut };
}

/** Nobody can fill the file, nor push out what a computer at home or somebody else said. */
function withoutTooMany(view: PhonesView, options: Pick<SettleOptions, "isClose">): NewPhones {
  const { all } = view;
  if (all.length <= MAX_OF_PERSON) return all;
  const placed = all.map((naming) => placedIn(view, { naming }));
  const people = groupsOf(placed, { keyOf: ({ first }) => first }).map((theirs) => {
    // Those named for the first phone stay before those named for a new one, and those for a phone that is out go first.
    const nearest = theirs.toSorted((one, two) => {
      return Number(one.isOut) - Number(two.isOut) || one.depth - two.depth;
    });
    return nearest.slice(0, MAX_OF_PERSON);
  });
  const ranked = people.flatMap((theirs) => {
    const isClose = theirs.some(({ first }) => options.isClose(first));
    return theirs.map(({ naming }, index) => ({ naming, rank: isClose ? -1 : index }));
  });
  // The first naming of everybody before the second of anybody.
  const sorted = ranked.toSorted((one, two) => one.rank - two.rank);
  const kept = new Set(sorted.slice(0, MAX_ALL_NAMINGS).map(({ naming }) => naming));
  return kept.size === all.length ? all : all.filter((each) => kept.has(each));
}

/** When the next silence is over; undefined when this device waits for none. */
export function nextSilenceEnds(view: PhonesView): number | undefined {
  const olds = [...new Set(view.all.map(({ said }) => said.old))];
  const ends = olds.flatMap((old) => {
    const { waiting, canSilenceDecide } = view.lineAfter(old);
    if (!canSilenceDecide) return [];
    return waiting.flatMap(({ heardAt }) => (heardAt === undefined ? [] : [heardAt + SILENCE_MS]));
  });
  return ends.length === 0 ? undefined : Math.min(...ends);
}

/** The phone that speaks for the person now, whichever of their phones is named. */
export function phoneNow(view: PhonesView, options: PhoneOptions): string {
  return lastInLine(view.lineAfter, options);
}

function lastInLine(lineAfter: PhonesView["lineAfter"], options: PhoneOptions): string {
  const seen = new Set<string>();
  let { phone } = options;
  while (!seen.has(phone)) {
    seen.add(phone);
    phone = lineAfter(phone).next?.said.phone ?? phone;
  }
  return phone;
}

/** Whether the lost phone itself said yes to the one that took its place. */
export function saidYes(view: Pick<PhonesView, "lineAfter">, options: PhoneOptions): boolean {
  const { next } = view.lineAfter(options.phone);
  return next !== undefined && isAgreed(next);
}

/** The namings by which the phone stands for the person's first one, the oldest first. */
export function namingsBefore(view: PhonesView, options: PhoneOptions): NewPhone[] {
  const namings: NewPhone[] = [];
  let naming = view.namingOf(options.phone);
  while (naming !== undefined && !namings.includes(naming)) {
    namings.unshift(naming);
    naming = view.namingOf(naming.said.old);
  }
  return namings;
}

/** "waiting": the old phone can still say no. "out": it did, or another phone came in. */
export type PhoneState = { state: "waiting" | "followed" | "out"; endsAt?: number };

/** How far this device is with a phone that was named. `endsAt` is unset while silence cannot decide. */
export function stateOf(
  view: Pick<PhonesView, "lineAfter" | "namingOf">,
  options: PhoneOptions,
): PhoneState | undefined {
  const naming = view.namingOf(options.phone);
  if (naming === undefined) return undefined;
  const { next, waiting, canSilenceDecide } = view.lineAfter(naming.said.old);
  if (naming === next) return { state: "followed" };
  if (!waiting.includes(naming)) return { state: "out" };
  const { heardAt } = naming;
  const isEnding = heardAt !== undefined && canSilenceDecide;
  return { state: "waiting", ...(isEnding ? { endsAt: heardAt + SILENCE_MS } : {}) };
}

/** Whether this device followed the phone, and then another one the same computer named after it: the person had both. One nobody followed can be anybody's. */
export function isReplacedAgain(view: PhonesView, options: PhoneOptions): boolean {
  const naming = view.namingOf(options.phone);
  if (naming === undefined || !isFollowed(naming)) return false;
  const { next } = view.lineAfter(naming.said.old);
  const isNewer = next !== undefined && next.said.counter > naming.said.counter;
  return isNewer && next.said.computer === naming.said.computer;
}

/**
 * The phones whose place this one took, step by step, each step followed on this device, with those the same
 * computer named before and that broke. None while the old phone can still say no, or after its no: until then
 * anybody at the computer can have named it.
 */
export function phonesReplacedBy(view: PhonesView, options: PhoneOptions): Set<string> {
  const replaced = new Set<string>();
  let { phone } = options;
  while (stateOf(view, { phone })?.state === "followed") {
    const old = view.namingOf(phone)?.said.old;
    if (old === undefined || replaced.has(old)) break;
    replaced.add(old);
    for (const { said } of view.all) {
      const isBroken = said.old === old && isReplacedAgain(view, { phone: said.phone });
      if (isBroken && !view.isRefused(said.phone)) replaced.add(said.phone);
    }
    phone = old;
  }
  return replaced;
}

interface StandOptions {
  identity: string;
  /** Whose device it is by the lists of computers alone. */
  base: Whose;
}

/** Whose device it is, with the new phones: one stands for the phone it replaces, up to the person's first. The replaced one is shut out. */
export function standsFor(view: PhonesView, options: StandOptions): Whose {
  const { identity, base } = options;
  let { person, isShutOut } = base;
  // A computer goes on as the person's, whichever of their phones it is with, unless that one was refused.
  const isPhone = person === identity;
  if (isPhone) isShutOut ||= phoneNow(view, { phone: identity }) !== identity;
  else isShutOut ||= view.isRefused(person) || !view.isKept({ person, identity });
  const seen = new Set<string>();
  while (!seen.has(person)) {
    seen.add(person);
    const naming = view.namingOf(person);
    if (naming === undefined) break;
    if (isPhone) isShutOut ||= stateOf(view, { phone: person })?.state === "out";
    person = naming.said.old;
  }
  if (base.formerly === undefined) return { ...base, person, isShutOut };
  // The phone that listed it stays too: one that was refused, or still waits, is no phone of that person.
  const formerly = base.formerly.flatMap((phone) => {
    return [phone, namingsBefore(view, { phone })[0]?.said.old ?? phone];
  });
  return { ...base, person, isShutOut, formerly: [...new Set(formerly)] };
}

/** The new phones whose lists of computers count for nothing. */
export function refusedPhones(view: PhonesView): Set<string> {
  const phones = view.all.map(({ said }) => said.phone);
  return new Set(phones.filter((phone) => view.isRefused(phone)));
}

/** New phones this phone may say no to, and has not answered yet. Each phone once. */
export function questionsFor(view: PhonesView, options: PhoneOptions): NewPhone[] {
  const { phone } = options;
  const questions = new Map<string, NewPhone>();
  for (const naming of view.all) {
    const { said, answers } = naming;
    const { next, waiting } = view.lineAfter(said.old);
    const isOpen = naming === next || waiting.includes(naming);
    // A phone the same computer named before can say no as well.
    const isEarlier = view.all.some((each) => {
      const isSameLine = each.said.old === said.old && each.said.computer === said.computer;
      return isSameLine && each.said.phone === phone && each.said.counter < said.counter;
    });
    const isAsked = said.old === phone || isEarlier;
    const isAnswered = answers.some((each) => each.said.from === phone);
    const isQuestion = isOpen && isAsked && !isAnswered;
    if (isQuestion) questions.set(said.phone, naming);
  }
  return [...questions.values()];
}

/**
 * Until when nothing that phone says may make this device delete anything; undefined when it may. For good
 * while this device does not follow it.
 */
export function noDeleteUntil(view: PhonesView, options: PhoneOptions): number | undefined {
  const ends: number[] = [];
  const seen = new Set<string>();
  let { phone } = options;
  while (!seen.has(phone)) {
    seen.add(phone);
    const naming = view.namingOf(phone);
    if (naming === undefined) break;
    const { next } = view.lineAfter(naming.said.old);
    if (next?.said.phone !== phone) return Infinity;
    if (!isAgreed(next)) ends.push((next.followedAt ?? Infinity) + NO_DELETE_MS);
    phone = naming.said.old;
  }
  return ends.length === 0 ? undefined : Math.max(...ends);
}

interface NamedOptions {
  computer: string;
  /** The phone it names one for. */
  old: string;
}

/** The counter for the next phone this computer names: above all it named, and above the one the old phone came by. */
export function nextNamingCounter(all: NewPhones, options: NamedOptions): number {
  const { computer, old } = options;
  const named = all.filter(({ said }) => said.computer === computer || said.phone === old);
  return Math.max(0, ...named.map(({ said }) => said.counter)) + 1;
}
