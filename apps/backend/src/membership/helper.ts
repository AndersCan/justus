/**
 * The Admin's own notes on their helper: which device it is, what it was told, and the
 * answers on their way through it. Pure: every change gives a new value, and one that
 * changes nothing gives back the same. Decision in docs/adr/0007-helper.md.
 */
import { type HeldVersions, isSameHeld, readHeld, YES_KEPT_MS } from "./helping";
import {
  type Asker,
  type HelpedAlbum,
  isHexKey,
  isTextJSON,
  MAX_ASKERS,
  MAX_HELPED_ALBUMS,
  parseAll,
  parseSigned,
  readHelpedAlbum,
  type Signed,
} from "./records";

/** The most earlier helpers kept to be told. One that never comes back finds out from the album itself. */
export const MAX_PAST_HELPERS = 20;

const ANSWERS = ["accepted", "declined", "linkOff"] as const;
export type AnswerName = (typeof ANSWERS)[number];

/** The answer to one ask that came through the helper. */
export type AnswerOnTheWay = {
  folderId: string;
  code: string;
  /** The asker. */
  identity: string;
  askedAt: number;
  answer: AnswerName;
  /** Missing until it is signed. */
  letter?: LetterOnTheWay;
  /** The helper said it can hand over this letter. */
  isKept: boolean;
  /** What it had of the album when it said so of a yes. */
  held?: HeldVersions;
  /** Counts for the age of a yes that is not signed, or that was signed before this phone's clock was put back. */
  since?: number;
};

export type LetterOnTheWay = { signed: Signed; answeredAt: number };

export type HelperChoice = {
  /** The identity of the helper; unset when there is none. */
  helper?: string;
  /** The albums the helper last said it takes asks for. */
  confirmed: readonly HelpedAlbum[];
  /** Earlier helpers who were not told yet that it is over, oldest first. */
  past: readonly string[];
  answers: readonly AnswerOnTheWay[];
  /** The time in the letter signed last, or 0. A later one gets a later time, also when this phone's clock went back or that answer was taken back. */
  answeredAt: number;
};

export const NO_HELPER: HelperChoice = { confirmed: [], past: [], answers: [], answeredAt: 0 };

interface ChooseOptions {
  /** Unset ends the help. */
  helper: string | undefined;
}

interface HelperOptions {
  helper: string;
}

interface AlbumsOptions {
  albums: readonly HelpedAlbum[];
}

/** Whose ask, and through which link. */
export type AskOfSomebody = Pick<AnswerOnTheWay, "code" | "identity">;

interface AskersOptions {
  askers: readonly Asker[];
  /** Asks the helper may have got after it wrote this list: that they are not on it says nothing. */
  unsure?: readonly AskOfSomebody[];
}

interface OnTheWayOptions {
  folderId: string;
  /** This phone's last write to the album's lists and keyring; undefined while that is not known. */
  versions: HeldVersions | undefined;
}

export type AnsweredAsk = Pick<
  AnswerOnTheWay,
  "folderId" | "code" | "identity" | "askedAt" | "answer"
>;

interface LetterOptions {
  ask: AnsweredAsk;
  letter: LetterOnTheWay;
}

/** Another helper, or none: what went through the one before is over, and they have to hear it. */
export function chooseHelper(state: HelperChoice, options: ChooseOptions): HelperChoice {
  const { helper } = options;
  const { helper: before, past, answeredAt } = state;
  if (helper === before) return state;
  const toTell = [...past, ...(before === undefined ? [] : [before])];
  const others = [...new Set(toTell)].filter((each) => each !== helper).slice(-MAX_PAST_HELPERS);
  return { ...NO_HELPER, answeredAt, past: others, ...(helper === undefined ? {} : { helper }) };
}

/** An earlier helper knows that it is over. */
export function forgetPast(state: HelperChoice, options: HelperOptions): HelperChoice {
  const past = state.past.filter((each) => each !== options.helper);
  return past.length === state.past.length ? state : { ...state, past };
}

/** The helper answered to these albums. */
export function confirmHelp(state: HelperChoice, options: AlbumsOptions): HelperChoice {
  const { albums } = options;
  const isSame = JSON.stringify(albums) === JSON.stringify(state.confirmed);
  return isSame ? state : { ...state, confirmed: albums };
}

export function isSameAsk(each: AskOfSomebody, other: AskOfSomebody): boolean {
  return each.code === other.code && each.identity === other.identity;
}

/** This ask is answered, and the answer is on its way until the helper says it has it. Another answer to the same ask starts over: the helper has the letter of before. */
export function oweAnswer(state: HelperChoice, ask: AnsweredAsk): HelperChoice {
  const before = state.answers.find((each) => isSameAsk(each, ask));
  const { folderId, code, identity, askedAt, answer } = ask;
  const isSame = before?.askedAt === askedAt && before.folderId === folderId;
  if (isSame && before.answer === answer) return state;
  const others = state.answers.filter((each) => each !== before);
  const owed = { folderId, code, identity, askedAt, answer, isKept: false };
  return { ...state, answers: [...others, owed].slice(-MAX_ASKERS) };
}

/** The answers without those that `isOver`. */
export function dropAnswers(
  state: HelperChoice,
  isOver: (answer: AnswerOnTheWay) => boolean,
): HelperChoice {
  const answers = state.answers.filter((each) => !isOver(each));
  return answers.length === state.answers.length ? state : { ...state, answers };
}

interface NowOptions {
  now: number;
}

/** When this yes is too old for the helper to hand on; undefined for another answer. */
export function yesEndsAt(owed: AnswerOnTheWay): number | undefined {
  const from = owed.since ?? owed.letter?.answeredAt;
  return owed.answer === "accepted" && from !== undefined ? from + YES_KEPT_MS : undefined;
}

/** The answers without each yes that is too old for the helper to hand on. The Admin's own phone still gives it. One with no time, or a time still to come, counts from now. */
export function endOldYeses(state: HelperChoice, options: NowOptions): HelperChoice {
  const { now } = options;
  const latest = now + YES_KEPT_MS;
  const timed = state.answers.map((each) => {
    const isTimed = each.answer !== "accepted" || (yesEndsAt(each) ?? Infinity) <= latest;
    return isTimed ? each : { ...each, since: now };
  });
  const answers = timed.filter((each) => (yesEndsAt(each) ?? Infinity) > now);
  const isSame =
    answers.length === state.answers.length &&
    answers.every((each, position) => each === state.answers[position]);
  return isSame ? state : { ...state, answers };
}

/** The letter for an answer that is on its way, in place of the one before. */
export function signedAnswer(state: HelperChoice, options: LetterOptions): HelperChoice {
  const { ask, letter } = options;
  const owed = state.answers.find((each) => {
    return isSameAsk(each, ask) && each.askedAt === ask.askedAt && each.answer === ask.answer;
  });
  if (owed === undefined) return state;
  const { held: _before, since: _since, ...others } = owed;
  const signed = { ...others, letter, isKept: false };
  const answers = state.answers.map((each) => (each === owed ? signed : each));
  return { ...state, answers, answeredAt: Math.max(state.answeredAt, letter.answeredAt) };
}

/** What the helper says it keeps. An ask it does not list was collected or taken back. */
export function hearAskers(state: HelperChoice, options: AskersOptions): HelperChoice {
  const { askers, unsure = [] } = options;
  const answers = state.answers.flatMap((answer) => {
    const asker = askers.find((each) => isSameAsk(each, answer));
    if (asker === undefined) return unsure.some((each) => isSameAsk(each, answer)) ? [answer] : [];
    const { held: before, ...rest } = answer;
    const isKept = rest.letter !== undefined && asker.kept === rest.letter.signed.signature;
    const held = isKept && rest.answer === "accepted" ? readHeld(asker) : undefined;
    const isSame = isKept === answer.isKept && isSameHeld(held, before);
    return isSame ? [answer] : [{ ...rest, isKept, ...(held && { held }) }];
  });
  const isSame =
    answers.length === state.answers.length &&
    answers.every((each, position) => each === state.answers[position]);
  return isSame ? state : { ...state, answers };
}

type ArrivedOptions = Pick<OnTheWayOptions, "versions">;

/** Whether the helper can let the asker in alone: also with what this phone added since the helper looked. */
function isArrived(answer: AnswerOnTheWay, options: ArrivedOptions): boolean {
  const { versions } = options;
  const { isKept, held } = answer;
  if (!isKept || answer.answer !== "accepted") return isKept;
  if (held === undefined || versions === undefined) return false;
  const { listsVersion, keyringVersion = 0 } = versions;
  return held.listsVersion >= listsVersion && (held.keyringVersion ?? 0) >= keyringVersion;
}

/** How many times the Admin said yes or no in this album and the helper cannot hand it over yet. That a link is off is nobody's answer: nothing is lost when this phone is closed before it is there. */
export function answersOnTheWay(state: HelperChoice, options: OnTheWayOptions): number {
  const { folderId, versions } = options;
  return state.answers.filter((each) => {
    return (
      each.folderId === folderId && each.answer !== "linkOff" && !isArrived(each, { versions })
    );
  }).length;
}

/** Whether the helper takes asks for this album through its link as it is now. */
export function isReadyFor(state: HelperChoice, album: HelpedAlbum): boolean {
  return state.confirmed.some((each) => each.album === album.album && each.code === album.code);
}

export function choiceToJson(state: HelperChoice): unknown {
  return { version: 1, ...state };
}

type Fields = { [field: string]: unknown };

function isKey(value: unknown): value is string {
  return typeof value === "string" && isHexKey(value) && value === value.toLowerCase();
}

function isTime(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

function readName(raw: unknown): AnswerName | undefined {
  return ANSWERS.find((each) => each === raw);
}

function readAnswer(raw: Fields): AnswerOnTheWay | undefined {
  const { folderId, code, identity, askedAt, isKept, letter, since } = raw;
  if (typeof folderId !== "string" || !isKey(code) || !isKey(identity)) return undefined;
  if (!isTime(askedAt) || typeof isKept !== "boolean") return undefined;
  const name = readName(raw.answer);
  if (name === undefined) return undefined;
  const held = readHeld(raw.held);
  const extra = { ...(held && { held }), ...(isTime(since) && { since }) };
  const answer = { folderId, code, identity, askedAt, answer: name, isKept, ...extra };
  if (letter === undefined) return answer;
  if (!isTextJSON(letter)) return undefined;
  const { answeredAt } = letter;
  const signed = parseSigned(letter.signed);
  if (signed === undefined || !isTime(answeredAt)) return undefined;
  return { ...answer, letter: { signed, answeredAt } };
}

/** The choice in the parsed file, or undefined when it is not one this version wrote. */
export function choiceFromJson(parsed: unknown): HelperChoice | undefined {
  if (!isTextJSON(parsed) || parsed.version !== 1) return undefined;
  const { helper, past, answeredAt } = parsed;
  const confirmed = parseAll(parsed.confirmed, { most: MAX_HELPED_ALBUMS, read: readHelpedAlbum });
  const answers = parseAll(parsed.answers, { most: MAX_ASKERS, read: readAnswer });
  if (confirmed === undefined || answers === undefined) return undefined;
  if (!Array.isArray(past) || !past.every(isKey) || !isTime(answeredAt)) return undefined;
  const choice = { confirmed, past, answers, answeredAt };
  if (helper === undefined) return choice;
  return isKey(helper) ? { helper, ...choice } : undefined;
}
