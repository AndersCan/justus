/**
 * Which phone stands for which: a new phone that a person's computer named takes the place of the old one,
 * unless the old one says no. Pure: every change gives a new value, and news that says nothing new gives back
 * the same. Each device decides by itself. Decision in docs/adr/0011-a-lost-phone.md.
 */
import {
  isTextJSON,
  MAX_PHONE_ANSWERS,
  type NewPhoneNews,
  readNewPhoneNews,
  type Signed,
} from "../membership/records";
import type { VerifyOptions } from "../devices/device-texts";
import type { Whose } from "../devices/known-devices";
import {
  type NewPhoneText,
  type PhoneAnswerText,
  readNewPhone,
  readPhoneAnswer,
} from "./new-phone-texts";

const HOUR_MS = 60 * 60_000;
/** How long a device waits for a no before it takes silence for a yes. */
export const SILENCE_MS = 24 * HOUR_MS;
/** How long after a silence nothing the new phone says makes a device delete anything. */
export const NO_DELETE_MS = 30 * 24 * HOUR_MS;
/** Of how many namings of one old phone this device keeps, newest first. */
const MAX_NAMINGS = 16;
const MAX_ALL_NAMINGS = 300;

type Answer = { signed: Signed; said: PhoneAnswerText };

type Followed = {
  /** By the clock of this device. */
  at: number;
  why: "yes" | "silence";
};

/** One naming, and how far this device is with it. */
export type NewPhone = {
  said: NewPhoneText;
  byComputer: Signed;
  byPhone: Signed;
  answers: readonly Answer[];
  /** When this device could first have followed it, by its own clock. */
  heardAt?: number;
  /** This device takes the new phone for the person's. */
  followed?: Followed;
};

export type NewPhones = readonly NewPhone[];

export const NO_NEW_PHONES: NewPhones = [];

interface RelationOptions {
  person: string;
  identity: string;
}

/** What this device knows of computers. The rules are in known-devices.ts. */
export interface PhoneComputers {
  /** Whether the device is a computer on the newest list of that phone, or one it shut out. */
  relationTo(options: RelationOptions): "computer" | "shutOut" | "none";
}

interface HearOptions extends VerifyOptions {
  news: NewPhoneNews;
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

function answersIn(signed: readonly Signed[], options: VerifyOptions): Answer[] {
  const { verify } = options;
  return signed.flatMap((each) => {
    const said = readPhoneAnswer(each, { verify });
    return said ? [{ signed: each, said }] : [];
  });
}

/** One answer of each phone. A no stands, whatever that phone says before or after. */
function mergedAnswers(answers: readonly Answer[]): Answer[] {
  const byPhone = new Map<string, Answer>();
  for (const answer of answers) {
    const { from } = answer.said;
    if (byPhone.get(from)?.said.answer !== "no") byPhone.set(from, answer);
  }
  return [...byPhone.values()]
    .toSorted((one, two) => (one.said.from < two.said.from ? -1 : 1))
    .slice(0, MAX_PHONE_ANSWERS);
}

function answersText(answers: readonly Answer[]): string {
  return JSON.stringify(answers.map(({ said }) => said));
}

function newestFirst(one: NewPhone, two: NewPhone): number {
  const byCounter = two.said.counter - one.said.counter;
  if (byCounter !== 0) return byCounter;
  return one.byComputer.text < two.byComputer.text ? -1 : 1;
}

/** Those this device follows stay; of the others the newest, so that nobody fills the file. */
function withoutTooMany(all: NewPhones): NewPhones {
  const kept = all.filter((each) => {
    if (each.followed) return true;
    const others = all.filter(({ said }) => said.old === each.said.old);
    return others.toSorted(newestFirst).indexOf(each) < MAX_NAMINGS;
  });
  const isFull = kept.length > MAX_ALL_NAMINGS;
  if (!isFull) return kept.length === all.length ? all : kept;
  const followed = kept.filter((each) => each.followed);
  const others = kept.filter((each) => !each.followed);
  return [...followed, ...others.slice(-MAX_ALL_NAMINGS)];
}

/** Takes in a naming both devices signed, and what phones said to it. */
export function hearNewPhone(all: NewPhones, options: HearOptions): NewPhones {
  const { news, verify } = options;
  const { byComputer, byPhone } = news;
  if (byComputer.text !== byPhone.text) return all;
  const said = readNewPhone(byComputer, { verify, signer: "computer" });
  if (!said || !readNewPhone(byPhone, { verify, signer: "phone" })) return all;
  const before = all.find((each) => each.byComputer.text === byComputer.text);
  const heard = answersIn(news.answers, { verify }).filter(
    (each) => each.said.phone === said.phone,
  );
  const answers = mergedAnswers([...(before?.answers ?? []), ...heard]);
  if (before === undefined) {
    return withoutTooMany([...all, { said, byComputer, byPhone, answers }]);
  }
  if (answersText(before.answers) === answersText(answers)) return all;
  return all.map((each) => (each === before ? { ...each, answers } : each));
}

/** The phones whose no counts: the one it replaces, and those the same computer named for that before. */
function mayRefuse(naming: NewPhone, options: LinkOptions): string[] {
  const { old, computer, counter } = naming.said;
  const earlier = options.all.filter((each) => {
    const isSameLine = each.said.old === old && each.said.computer === computer;
    return isSameLine && each.said.counter < counter && !isRefused(each, options);
  });
  return [old, ...earlier.map(({ said }) => said.phone)];
}

function isRefused(naming: NewPhone, options: LinkOptions): boolean {
  const { computer } = naming.said;
  return mayRefuse(naming, options).some((phone) => {
    const saidNo = naming.answers.some(({ said }) => said.from === phone && said.answer === "no");
    const relation = options.computers.relationTo({ person: phone, identity: computer });
    return saidNo || relation === "shutOut";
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
  /** Those that may come after it. More than one: silence decides for none of them. */
  waiting: NewPhone[];
};

interface PhoneOptions extends LinkOptions {
  old: string;
}

/** What may take the place of the phone. */
function lineAfter(options: PhoneOptions): Line {
  const { all, old } = options;
  const standing = all.filter((each) => {
    return each.said.old === old && isTheirs(each, options) && !isRefused(each, options);
  });
  const followed = standing.filter((each) => each.followed);
  const [next] = followed.toSorted(newestFirst);
  const newest = new Map<string, number>();
  for (const { said } of standing) {
    newest.set(said.computer, Math.max(said.counter, newest.get(said.computer) ?? 0));
  }
  const waiting = standing.filter((each) => {
    const { said } = each;
    if (each.followed || said.counter !== newest.get(said.computer)) return false;
    // Another computer names nobody any more once one is followed.
    const isLater = said.computer === next?.said.computer && said.counter > next.said.counter;
    return next === undefined || isLater;
  });
  return { next, waiting };
}

interface DecideOptions extends SettleOptions {
  line: Line;
}

function decided(naming: NewPhone, options: DecideOptions): NewPhone {
  const { line, now, isConnected } = options;
  const { old } = naming.said;
  // A clock that was set back must not make the wait longer.
  const heardAt = Math.min(naming.heardAt ?? now, now);
  const askedPhones = [old, line.next?.said.phone];
  const isAgreed = naming.answers.some(({ said }) => {
    return said.answer === "yes" && askedPhones.includes(said.from);
  });
  if (isAgreed) return { ...naming, heardAt, followed: { at: now, why: "yes" } };
  const isAlone = line.waiting.length === 1;
  const isSilent = isAlone && isConnected && now - heardAt >= SILENCE_MS;
  if (isSilent) return { ...naming, heardAt, followed: { at: now, why: "silence" } };
  return heardAt === naming.heardAt ? naming : { ...naming, heardAt };
}

function settledOnce(all: NewPhones, options: SettleOptions): NewPhones {
  const { computers } = options;
  const lines = new Map<string, Line>();
  for (const { said } of all) {
    if (!lines.has(said.old)) lines.set(said.old, lineAfter({ all, computers, old: said.old }));
  }
  const after = all.map((each) => {
    const line = lines.get(each.said.old);
    if (each.followed && isRefused(each, { all, computers })) {
      const { followed: _undone, ...others } = each;
      return others;
    }
    return line?.waiting.includes(each) ? decided(each, { ...options, line }) : each;
  });
  return after.every((each, index) => each === all[index]) ? all : after;
}

/** Follows whom it is time to follow, and nobody any more who was refused since. */
export function settledPhones(all: NewPhones, options: SettleOptions): NewPhones {
  let before = all;
  // One no can end a phone and bring back the one before it.
  for (let round = 0; round <= all.length; round += 1) {
    const after = settledOnce(before, options);
    if (after === before) break;
    before = after;
  }
  return before;
}

/** When the next silence is over; undefined when this device waits for none. */
export function nextSilenceEnds(all: NewPhones, options: ComputerOptions): number | undefined {
  const { computers } = options;
  const olds = [...new Set(all.map(({ said }) => said.old))];
  const ends = olds.flatMap((old) => {
    const { waiting } = lineAfter({ all, computers, old });
    const [heardAt] = waiting.length === 1 ? waiting.map((each) => each.heardAt) : [];
    return heardAt === undefined ? [] : [heardAt + SILENCE_MS];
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

/** New phones this phone may say no to, and has not answered yet. */
export function questionsFor(all: NewPhones, options: IdentityOptions): NewPhone[] {
  const { identity, computers } = options;
  return all.filter((naming) => {
    if (naming.answers.some(({ said }) => said.from === identity)) return false;
    const line = lineAfter({ all, computers, old: naming.said.old });
    const isOpen = naming === line.next || line.waiting.includes(naming);
    return isOpen && mayRefuse(naming, { all, computers }).includes(identity);
  });
}

/** Until when nothing that phone says may make this device delete anything; undefined when it may. */
export function noDeleteUntil(all: NewPhones, options: IdentityOptions): number | undefined {
  const { computers } = options;
  const ends: number[] = [];
  const seen = new Set<string>();
  let { identity } = options;
  while (!seen.has(identity)) {
    seen.add(identity);
    const place = placeOf({ all, computers, identity });
    if (place === undefined) break;
    const { followed, said } = place.naming;
    if (followed?.why === "silence") ends.push(followed.at + NO_DELETE_MS);
    identity = said.old;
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

/** What to tell others about the naming. */
export function newsOf(naming: NewPhone): NewPhoneNews {
  const { byComputer, byPhone, answers } = naming;
  return { byComputer, byPhone, answers: answers.map(({ signed }) => signed) };
}

export function newPhonesToJson(all: NewPhones): unknown {
  const phones = all.map((naming) => {
    const { heardAt, followed } = naming;
    return { ...newsOf(naming), heardAt, followed };
  });
  return { version: 1, phones };
}

function followedOf(value: unknown): Followed | undefined {
  if (!isTextJSON(value) || typeof value.at !== "number") return undefined;
  const { at, why } = value;
  return why === "yes" || why === "silence" ? { at, why } : undefined;
}

/** The saved file; undefined when it has another shape. */
export function newPhonesFromJson(parsed: unknown, options: VerifyOptions): NewPhones | undefined {
  if (!isTextJSON(parsed) || parsed.version !== 1) return undefined;
  if (!Array.isArray(parsed.phones)) return undefined;
  return parsed.phones.flatMap((saved: unknown) => {
    const news = readNewPhoneNews(saved);
    if (news === undefined || !isTextJSON(saved)) return [];
    const [heard] = hearNewPhone(NO_NEW_PHONES, { ...options, news });
    if (heard === undefined) return [];
    const followed = followedOf(saved.followed);
    const { heardAt } = saved;
    return [
      {
        ...heard,
        ...(typeof heardAt === "number" ? { heardAt } : {}),
        ...(followed ? { followed } : {}),
      },
    ];
  });
}
