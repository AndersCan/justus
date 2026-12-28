/**
 * What this device heard of new phones that take the place of old ones: signed texts, how many of them it
 * keeps, and the saved file. Whom it follows is decided in new-phones.ts.
 */
import type { VerifyOptions } from "../devices/device-texts";
import {
  isTextJSON,
  MAX_PHONE_ANSWERS,
  type NewPhoneNews,
  readNewPhoneNews,
  type Signed,
} from "../membership/records";
import {
  type NewPhoneText,
  type PhoneAnswerText,
  readNewPhone,
  readPhoneAnswer,
} from "./new-phone-texts";

/** Of how many namings by one computer for one old phone this device keeps, newest first. */
const MAX_NAMINGS = 16;
/** Of one person: a phone can be named for a new phone, and so on. */
const MAX_OF_PERSON = 64;
const MAX_ALL_NAMINGS = 1000;

type Answer = { signed: Signed; said: PhoneAnswerText };

/** One naming, and how far this device is with it. */
export type NewPhone = {
  said: NewPhoneText;
  byComputer: Signed;
  byPhone: Signed;
  answers: readonly Answer[];
  /** When this device could first have followed it, by its own clock. */
  heardAt?: number;
  /** When this device took the old phone's silence for a yes, by its own clock. */
  followedAt?: number;
};

export type NewPhones = readonly NewPhone[];

export const NO_NEW_PHONES: NewPhones = [];

interface AllOptions {
  all: NewPhones;
}

interface HearOptions extends VerifyOptions {
  news: NewPhoneNews;
}

interface GroupOptions<Item> {
  keyOf: (item: Item) => string;
}

export function groupsOf<Item>(items: readonly Item[], options: GroupOptions<Item>): Item[][] {
  const groups = new Map<string, Item[]>();
  for (const item of items) {
    const key = options.keyOf(item);
    const group = groups.get(key);
    if (group) group.push(item);
    else groups.set(key, [item]);
  }
  return [...groups.values()];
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
  return [...byPhone.values()];
}

/** Whether they are two phones one computer named for the same old one. */
function isSameLine(one: NewPhoneText, two: NewPhoneText): boolean {
  return one.old === two.old && one.computer === two.computer;
}

/** Anybody can sign an answer, so those that may count go first. */
function withoutTooManyAnswers(naming: NewPhone, options: AllOptions): NewPhone {
  const { said, answers } = naming;
  const line = options.all.filter((each) => isSameLine(each.said, said));
  const named = new Set(line.map((each) => each.said.phone));
  function rankOf(from: string): number {
    if (from === said.old) return 0;
    return named.has(from) ? 1 : 2;
  }
  const kept = answers
    .toSorted((one, two) => {
      const byRank = rankOf(one.said.from) - rankOf(two.said.from);
      return byRank || (one.said.from < two.said.from ? -1 : 1);
    })
    .slice(0, MAX_PHONE_ANSWERS);
  return { ...naming, answers: kept };
}

function answersText(answers: readonly Answer[]): string {
  return JSON.stringify(answers.map(({ said }) => said));
}

export function newestFirst(one: NewPhone, two: NewPhone): number {
  const byCounter = two.said.counter - one.said.counter;
  if (byCounter !== 0) return byCounter;
  return one.byComputer.text < two.byComputer.text ? -1 : 1;
}

/** The old phone said yes. */
export function isAgreed(naming: NewPhone): boolean {
  const { said, answers } = naming;
  return answers.some((each) => each.said.from === said.old && each.said.answer === "yes");
}

/** The one that counts first: a yes, then a silence, then the newest. */
export function strongestFirst(one: NewPhone, two: NewPhone): number {
  const byYes = Number(isAgreed(two)) - Number(isAgreed(one));
  if (byYes !== 0) return byYes;
  const bySilence = Number(two.followedAt !== undefined) - Number(one.followedAt !== undefined);
  return bySilence || newestFirst(one, two);
}

type Placed = {
  naming: NewPhone;
  /** The person's first phone. */
  first: string;
  /** How many of their phones were replaced before. */
  depth: number;
};

interface PlacedOptions {
  /** By a new phone, the one it replaces. */
  oldOf: ReadonlyMap<string, string>;
}

function placedIn(naming: NewPhone, options: PlacedOptions): Placed {
  const seen = new Set<string>();
  let first = naming.said.old;
  while (!seen.has(first)) {
    seen.add(first);
    first = options.oldOf.get(first) ?? first;
  }
  return { naming, first, depth: seen.size };
}

/** Nobody can fill the file, nor push out what a computer at home or somebody else said. */
function withoutTooMany(all: NewPhones): NewPhones {
  const lines = groupsOf(all, { keyOf: ({ said }) => `${said.old} ${said.computer}` });
  if (all.length <= MAX_OF_PERSON && lines.every(({ length }) => length <= MAX_NAMINGS)) return all;
  const strongest = lines.flatMap((line) => {
    const sorted = line.toSorted(strongestFirst);
    return sorted.slice(0, MAX_NAMINGS);
  });
  const oldOf = new Map(strongest.map(({ said }) => [said.phone, said.old]));
  const placed = strongest.map((naming) => placedIn(naming, { oldOf }));
  const kept = new Set<NewPhone>();
  for (const theirs of groupsOf(placed, { keyOf: ({ first }) => first })) {
    // Those named for the first phone stay before those named for a new one.
    const nearest = theirs.toSorted((one, two) => one.depth - two.depth);
    for (const { naming } of nearest.slice(0, MAX_OF_PERSON)) kept.add(naming);
  }
  const after = all.filter((each) => kept.has(each));
  return after.length > MAX_ALL_NAMINGS ? after.slice(0, MAX_ALL_NAMINGS) : after;
}

/** Takes in a naming both devices signed, and what phones said to it. */
export function hearNewPhone(all: NewPhones, options: HearOptions): NewPhones {
  const { news, verify } = options;
  const { byComputer, byPhone } = news;
  if (byComputer.text !== byPhone.text) return all;
  const said = readNewPhone(byComputer, { verify, signer: "computer" });
  if (!said || !readNewPhone(byPhone, { verify, signer: "phone" })) return all;
  // An answer is about the phone, however often it is named.
  const named = all.filter((each) => each.said.phone === said.phone);
  const heard = answersIn(news.answers, { verify }).filter(
    (each) => each.said.phone === said.phone,
  );
  const answers = mergedAnswers([...named.flatMap((each) => each.answers), ...heard]);
  const isNew = !named.some((each) => each.byComputer.text === byComputer.text);
  const fresh = { said, byComputer, byPhone, answers };
  const namings = isNew ? [...all, fresh] : all;
  const after = namings.map((each) => {
    if (each.said.phone !== said.phone) return each;
    const answered = withoutTooManyAnswers({ ...each, answers }, { all: namings });
    return answersText(each.answers) === answersText(answered.answers) ? each : answered;
  });
  const isSame = after.length === all.length && after.every((each, index) => each === all[index]);
  return isSame ? all : withoutTooMany(after);
}

/** What to tell others about the naming. */
export function newsOf(naming: NewPhone): NewPhoneNews {
  const { byComputer, byPhone, answers } = naming;
  return { byComputer, byPhone, answers: answers.map(({ signed }) => signed) };
}

export function newPhonesToJson(all: NewPhones): unknown {
  const phones = all.map((naming) => {
    const { heardAt, followedAt } = naming;
    return { ...newsOf(naming), heardAt, followedAt };
  });
  return { version: 1, phones };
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
    const { heardAt, followedAt } = saved;
    return [
      {
        ...heard,
        ...(typeof heardAt === "number" ? { heardAt } : {}),
        ...(typeof followedAt === "number" ? { followedAt } : {}),
      },
    ];
  });
}
