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

/** Of how many namings by one computer for one old phone this device keeps. */
export const MAX_NAMINGS = 16;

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

/** Whether this device ever took it for the person's phone, by silence or by a yes. */
export function isFollowed(naming: NewPhone): boolean {
  return naming.followedAt !== undefined || isAgreed(naming);
}

interface PhoneOptions {
  phone: string;
}

export function saidNo(naming: NewPhone, options: PhoneOptions): boolean {
  const { phone } = options;
  return naming.answers.some(({ said }) => said.from === phone && said.answer === "no");
}

/** With those that decide something, the first ones this device heard, and the newest: a stolen computer cannot push out what it named before. */
function withoutTooMany(all: NewPhones): NewPhones {
  const lines = groupsOf(all, { keyOf: ({ said }) => `${said.old} ${said.computer}` });
  const full = lines.filter(({ length }) => length > MAX_NAMINGS);
  if (full.length === 0) return all;
  const dropped = full.flatMap((line) => {
    const deciding = line.filter((each) => isAgreed(each) || each.followedAt !== undefined);
    const [agreed] = deciding.filter(isAgreed).toSorted(newestFirst);
    const followed = deciding.filter(({ followedAt }) => followedAt !== undefined);
    const newest = line.toSorted(newestFirst).slice(0, MAX_NAMINGS / 2);
    const first = agreed ? [agreed] : [];
    const kept = [...first, ...followed.slice(0, 2), ...newest, ...line];
    const names = new Set([...new Set(kept)].slice(0, MAX_NAMINGS));
    return line.filter((each) => !names.has(each));
  });
  return all.filter((each) => !dropped.includes(each));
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
