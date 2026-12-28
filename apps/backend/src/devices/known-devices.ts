/**
 * What this device knows of people's computers. Pure: every change gives a new value, and news that says
 * nothing new gives back the same. Decision in docs/adr/0009-a-person-has-devices.md.
 */
import {
  type DeviceBundle,
  MAX_DEVICE_LISTS,
  MAX_DEVICE_WORDS,
  MAX_SHUT_OUT,
  type Signed,
} from "../membership/records";
import {
  type DeviceListText,
  type ListedComputer,
  MAX_COMPUTERS,
  MAX_ON_LIST,
  type MyPersonText,
  readDeviceList,
  readMyPerson,
  type VerifyOptions,
} from "./device-texts";
import { readSavedPeople } from "./saved-devices";

/** Of how many people this device keeps the computers. */
export const MAX_PEOPLE = 500;
/**
 * Most characters of signed texts kept for people who are not close, all together. Somebody with 8 computers has
 * about 5,000, so 500 of them fit.
 */
export const MAX_STRANGERS_CHARS = 3_000_000;

/** A signed text, and what it says. */
type Read<Text> = { signed: Signed; said: Text };

type PersonDevices = {
  /** The newest list. More than one when two say different things under one counter. */
  lists: readonly Read<DeviceListText>[];
  /** The newest word to this person of each computer, by its identity. Also of one that is on no list any more. */
  words: Readonly<Record<string, Read<MyPersonText>>>;
  /** Every computer a list ever shut out. */
  shutOut: readonly string[];
  /**
   * Older lists with a shut-out that the newest ones do not say: they prove it to others, and to the phone itself
   * when it forgot. While there is room, also those with a computer that is on no list any more.
   */
  proofs: readonly Read<DeviceListText>[];
};

/** By person. */
export type KnownDevices = Readonly<Record<string, PersonDevices>>;

export const NO_DEVICES: KnownDevices = {};

const NOTHING_KNOWN: PersonDevices = { lists: [], words: {}, shutOut: [], proofs: [] };
/** Room for proofs beside the newest lists. */
const MAX_NEWEST_LISTS = MAX_DEVICE_LISTS - 1;

/** Whose a device is. A phone is its own person. */
export type Whose = {
  person: string;
  /** The person shut this computer out: it gets nothing any more, whatever it says since. */
  isShutOut: boolean;
  /** Whose computer it was, when it is nobody's now: a list without it does not undo that. */
  formerly?: readonly string[];
};

interface KnowOptions extends VerifyOptions {
  /** This device. It keeps its own word also before a list names it. */
  self: string;
}

interface HearOptions extends KnowOptions {
  bundle: DeviceBundle;
  /** Computers that a list of the person named before, though none in the bundle does. */
  wasNamed?: readonly string[];
}

interface IdentityOptions {
  identity: string;
}

interface WordOptions {
  than: Read<MyPersonText> | undefined;
}

interface PersonOptions {
  person: string;
}

interface ListWithOptions extends PersonOptions {
  computer: ListedComputer;
  /** Others that come onto the list later: their places are taken. */
  toCome?: readonly ListedComputer[];
}

interface ListWithoutOptions extends PersonOptions, IdentityOptions {}

function newestLists(lists: readonly Read<DeviceListText>[]): Read<DeviceListText>[] {
  const newest = Math.max(0, ...lists.map(({ said }) => said.counter));
  const byText = new Map<string, Read<DeviceListText>>();
  for (const list of lists) {
    if (list.said.counter === newest) byText.set(list.signed.text, list);
  }
  // Every device keeps the same ones, whatever came first.
  return [...byText.values()].toSorted(compareTexts).slice(0, MAX_NEWEST_LISTS);
}

function compareTexts(one: Read<DeviceListText>, two: Read<DeviceListText>): number {
  return one.signed.text < two.signed.text ? -1 : 1;
}

interface ProofOptions {
  newest: readonly Read<DeviceListText>[];
  shutOut: readonly string[];
  words: Words;
}

/**
 * Those of the lists that say a shut-out which the newest ones do not say, then those that name a computer
 * which is on no list any more. The newest such list first, and the same ones on every device.
 */
function proofsIn(
  lists: readonly Read<DeviceListText>[],
  options: ProofOptions,
): Read<DeviceListText>[] {
  const { newest, shutOut, words } = options;
  const isSaid = new Set(newest.flatMap(({ said }) => said.shutOut));
  const isNamedSince = new Set([...shutOut, ...newest.flatMap(computersOn)]);
  const proofs = new Set<Read<DeviceListText>>();
  const byAge = lists.toSorted((one, two) => {
    return two.said.counter - one.said.counter || compareTexts(one, two);
  });
  for (const list of byAge) {
    if (newest.length + proofs.size >= MAX_DEVICE_LISTS) break;
    const news = list.said.shutOut.filter((each) => !isSaid.has(each) && shutOut.includes(each));
    if (news.length === 0) continue;
    proofs.add(list);
    for (const each of news) isSaid.add(each);
    for (const each of computersOn(list)) isNamedSince.add(each);
  }
  for (const list of byAge) {
    if (newest.length + proofs.size >= MAX_DEVICE_LISTS) break;
    const news = computersOn(list).filter((each) => words[each] && !isNamedSince.has(each));
    if (news.length === 0) continue;
    proofs.add(list);
    for (const each of news) isNamedSince.add(each);
  }
  return [...proofs];
}

function computersOn(list: Read<DeviceListText>): string[] {
  return list.said.computers.map(({ identity }) => identity);
}

function isNamed(devices: PersonDevices, options: IdentityOptions): boolean {
  const { identity } = options;
  const isListed = devices.lists.some(({ said }) => {
    return said.computers.some((each) => each.identity === identity);
  });
  return isListed || devices.shutOut.includes(identity);
}

function isNewerWord(word: Read<MyPersonText>, options: WordOptions): boolean {
  const { than } = options;
  return than === undefined || word.said.counter > than.said.counter;
}

/** One text for everything the lists said, to tell whether something changed. */
function textsOf(devices: PersonDevices): string {
  const { lists, proofs, shutOut } = devices;
  const texts = [lists, proofs].map((all) => all.map(({ signed }) => signed.text));
  return JSON.stringify([...texts, shutOut]);
}

function sameWords(one: PersonDevices, two: PersonDevices): boolean {
  const words = Object.entries(two.words);
  if (words.length !== Object.keys(one.words).length) return false;
  return words.every(([from, { signed }]) => one.words[from]?.signed.text === signed.text);
}

/** The same for two texts only when who signed, what and the signature are the same. */
function keyOf(signed: Signed): string {
  return `${signed.publicKey}:${signed.signature}:${signed.text}`;
}

type Words = PersonDevices["words"];

interface WordsOptions extends HearOptions {
  person: string;
  /** Every computer the person's lists say something of, also the older ones: it was theirs then. */
  named: ReadonlySet<string>;
}

/**
 * With the newer words in the bundle. None is dropped, or a person who was removed from an album could sign a
 * list without their computer, and it would get the album again as nobody's. Once there is no room, a new
 * computer is not taken in: no other gives way to it.
 */
function wordsWith(before: Words, options: WordsOptions): Words {
  const { bundle, verify, self, person, named } = options;
  const words = { ...before };
  const kept = new Set(Object.values(before).map(({ signed }) => keyOf(signed)));
  for (const signed of bundle.words) {
    // Its signature was checked when it was taken in.
    if (kept.has(keyOf(signed))) continue;
    const said = readMyPerson(signed, { verify });
    if (said?.person !== person || said.from === person) continue;
    const { from } = said;
    // One place is for the word of this device itself.
    const hasRoom = Object.keys(words).length < MAX_DEVICE_WORDS - 1;
    const isTaken = from === self || words[from] !== undefined || (named.has(from) && hasRoom);
    if (isTaken && isNewerWord({ signed, said }, { than: words[from] })) {
      words[from] = { signed, said };
    }
  }
  return words;
}

interface ShutOutOptions {
  words: Words;
}

/** Of those the lists shut out, who is kept: all that gave their word, as only for them it does something, and others while they fit. */
function shutOutAmong(identities: Iterable<string>, options: ShutOutOptions): string[] {
  const { words } = options;
  // Sorted, so that hearing the same lists again changes nothing, however many there are.
  const all = [...new Set(identities)].toSorted();
  const inForce = all.filter((identity) => words[identity] !== undefined);
  const others = all.filter((identity) => words[identity] === undefined);
  const room = Math.max(0, MAX_SHUT_OUT - inForce.length);
  return [...inForce, ...others.slice(0, room)].toSorted();
}

/** Takes in what is newer in the bundle. Texts that are not signed by who they name say nothing. */
export function hearDevices(known: KnownDevices, options: HearOptions): KnownDevices {
  const { bundle, verify, wasNamed = [] } = options;
  const person = bundle.person.toLowerCase();
  const before = known[person] ?? NOTHING_KNOWN;
  const kept = new Map(
    [...before.lists, ...before.proofs].map((each) => [keyOf(each.signed), each]),
  );
  const lists = bundle.lists.flatMap((signed) => {
    const same = kept.get(keyOf(signed));
    if (same) return [same];
    const said = readDeviceList(signed, { verify });
    return said?.person === person ? [{ signed, said }] : [];
  });
  const all = [...before.lists, ...before.proofs, ...lists];
  const newest = newestLists(all);
  const everShutOut = [...before.shutOut, ...all.flatMap(({ said }) => said.shutOut)];
  const named = new Set([...all.flatMap(computersOn), ...everShutOut, ...wasNamed]);
  const words = wordsWith(before.words, { ...options, person, named });
  const shutOut = shutOutAmong(everShutOut, { words });
  const proofs = proofsIn(all, { newest, shutOut, words });
  const after = { lists: newest, words, shutOut, proofs };
  if (after.lists.length === 0 && Object.keys(words).length === 0) return known;
  const isSame = textsOf(before) === textsOf(after) && sameWords(before, after);
  return isSame ? known : { ...known, [person]: after };
}

/** The newest word of each computer, over everybody. */
function newestWords(known: KnownDevices): Map<string, Read<MyPersonText> | "two"> {
  const newest = new Map<string, Read<MyPersonText> | "two">();
  const counters = new Map<string, number>();
  for (const word of Object.values(known).flatMap(({ words }) => Object.values(words))) {
    const { from, counter } = word.said;
    const before = counters.get(from) ?? 0;
    if (counter < before) continue;
    counters.set(from, counter);
    // Two people under one counter: it is nobody's until it says more.
    newest.set(from, counter === before ? "two" : word);
  }
  return newest;
}

function whoseWithoutCache(known: KnownDevices): Map<string, Whose> {
  const whose = new Map<string, Whose>();
  for (const [identity, word] of newestWords(known)) {
    if (word === "two") continue;
    const { person } = word.said;
    if (isOnList(known, { person, identity })) whose.set(identity, { person, isShutOut: false });
  }
  // A computer has no computers. Else a shut-out one could bring in another by a list of its own.
  const computers = new Set(whose.keys());
  for (const [person, { shutOut, words }] of Object.entries(known)) {
    for (const identity of shutOut) if (words[identity]) computers.add(identity);
  }
  for (const [identity, { person }] of whose) {
    if (computers.has(person)) whose.delete(identity);
  }
  for (const [person, { shutOut, words }] of Object.entries(known)) {
    for (const identity of shutOut) {
      // Without its own word anybody could shut out somebody else's phone.
      if (words[identity]) whose.set(identity, { person, isShutOut: true });
    }
  }
  for (const [person, { words }] of Object.entries(known)) {
    for (const identity of Object.keys(words)) {
      const { person: now, formerly = [], ...rest } = whose.get(identity) ?? nobodys(identity);
      if (now !== identity) continue;
      whose.set(identity, { person: now, ...rest, formerly: [...formerly, person] });
    }
  }
  return whose;
}

function nobodys(identity: string): Whose {
  return { person: identity, isShutOut: false };
}

const indexes = new WeakMap<KnownDevices, Map<string, Whose>>();

/** Whose the device is. Without a list and its own word that agree, it is a person of its own. */
export function whoseDevice(known: KnownDevices, options: IdentityOptions): Whose {
  const { identity } = options;
  const index = indexes.get(known) ?? whoseWithoutCache(known);
  indexes.set(known, index);
  return index.get(identity) ?? nobodys(identity);
}

interface RelationOptions extends PersonOptions, IdentityOptions {}

/** What the person's phone and the device itself say of it, also when the device belongs to somebody else since. */
export function relationTo(
  known: KnownDevices,
  options: RelationOptions,
): "computer" | "shutOut" | "none" {
  const { person, identity } = options;
  const devices = known[person];
  // Without its own word it could be anybody's.
  if (devices?.words[identity] === undefined) return "none";
  if (devices.shutOut.includes(identity)) return "shutOut";
  return isNamed(devices, { identity }) ? "computer" : "none";
}

/** Whether the person's newest list names the computer, also before the computer gave its word. */
export function isOnList(known: KnownDevices, options: RelationOptions): boolean {
  const { person, identity } = options;
  const lists = known[person]?.lists ?? [];
  const isOnAll = lists.every(({ said }) => {
    return said.computers.some((each) => each.identity === identity);
  });
  return lists.length > 0 && isOnAll;
}

/** The person's computers. */
export function computersOf(known: KnownDevices, options: PersonOptions): ListedComputer[] {
  const { person } = options;
  const [list] = known[person]?.lists ?? [];
  return (list?.said.computers ?? []).filter(({ identity }) => {
    const whose = whoseDevice(known, { identity });
    return whose.person === person && !whose.isShutOut;
  });
}

/**
 * The computers on the person's newest list, whatever they said since. The person has to see each of them to
 * shut it out: others can still take one that says it is somebody else's for theirs.
 */
export function listedComputers(known: KnownDevices, options: PersonOptions): ListedComputer[] {
  return [...listNow(known, options).computers];
}

interface WithoutOptions {
  people: ReadonlySet<string>;
}

/** Without what these people said, and what computers said to them. */
export function withoutPeople(known: KnownDevices, options: WithoutOptions): KnownDevices {
  const { people } = options;
  const entries = Object.entries(known);
  const kept = entries.filter(([person]) => !people.has(person));
  return kept.length === entries.length ? known : Object.fromEntries(kept);
}

/** Every device of the person: news about the person is news about each of them. Also those shut out. */
export function devicesOf(known: KnownDevices, options: PersonOptions): string[] {
  const { person } = options;
  return [person, ...Object.keys(known[person]?.words ?? {})];
}

/** What to tell others about the person; undefined when they have no computer. */
export function bundleOf(known: KnownDevices, options: PersonOptions): DeviceBundle | undefined {
  const { person } = options;
  const devices = known[person];
  if (devices === undefined) return undefined;
  const lists = [...devices.lists, ...devices.proofs].map(({ signed }) => signed);
  const words = Object.values(devices.words).map(({ signed }) => signed);
  return { person, lists, words };
}

/** Whom the computer said last that it belongs to, also before the person's list names it. */
export function lastWordOf(
  known: KnownDevices,
  options: IdentityOptions,
): MyPersonText | undefined {
  const word = newestWords(known).get(options.identity);
  return word === "two" ? undefined : word?.said;
}

/** The counter for the next word of the computer: above all it said, also when two words had one counter. */
export function nextWordCounter(known: KnownDevices, options: IdentityOptions): number {
  const { identity } = options;
  const said = Object.values(known).flatMap(({ words }) => words[identity]?.said.counter ?? []);
  return Math.max(0, ...said) + 1;
}

function listNow(known: KnownDevices, options: PersonOptions): DeviceListText {
  const { person } = options;
  const devices = known[person] ?? NOTHING_KNOWN;
  const [first, ...others] = devices.lists;
  const computers = (first?.said.computers ?? []).filter(({ identity }) => {
    if (devices.shutOut.includes(identity)) return false;
    return others.every(({ said }) => said.computers.some((each) => each.identity === identity));
  });
  // Those on the newest list first: a next one says them all again, and older lists prove the rest.
  const said = devices.shutOut.filter((each) => first?.said.shutOut.includes(each));
  const all = [...new Set([...said, ...devices.shutOut])];
  // Sorted, so that two copies of one phone sign the same.
  const fitting = all.slice(0, MAX_ON_LIST - computers.length);
  const shutOut = fitting.toSorted();
  return { v: 1, person, from: person, counter: first?.said.counter ?? 0, computers, shutOut };
}

/** The phone's next list with the computer on it. An error word when it cannot be added. */
export function listWith(
  known: KnownDevices,
  options: ListWithOptions,
): DeviceListText | "full" | "shutOut" {
  const list = listNow(known, options);
  const { computer, toCome = [] } = options;
  if (list.shutOut.includes(computer.identity)) return "shutOut";
  const others = list.computers.filter(({ identity }) => identity !== computer.identity);
  const places = new Set([...others, ...toCome].map(({ identity }) => identity));
  places.delete(computer.identity);
  const isFull = places.size >= MAX_COMPUTERS;
  if (isFull || places.size + list.shutOut.length >= MAX_ON_LIST) return "full";
  return { ...list, counter: list.counter + 1, computers: [...others, computer] };
}

interface ListWithAllOptions extends PersonOptions {
  computers: readonly ListedComputer[];
}

/** The phone's next list with as many of these computers as fit, the first ones first. */
export function listWithAll(
  known: KnownDevices,
  options: ListWithAllOptions,
): DeviceListText | "full" | "shutOut" {
  const { person } = options;
  const list = listNow(known, { person });
  const have = new Set([...list.computers.map(({ identity }) => identity), ...list.shutOut]);
  const more = options.computers.filter(({ identity }) => !have.has(identity));
  const room = Math.min(MAX_COMPUTERS, MAX_ON_LIST - list.shutOut.length);
  const computers = [...list.computers, ...more].slice(0, room);
  return { ...list, counter: list.counter + 1, computers };
}

/** The phone's next list with the computer shut out. */
export function listWithout(known: KnownDevices, options: ListWithoutOptions): DeviceListText {
  const list = listNow(known, options);
  const { identity } = options;
  // A computer that only one of two lists names had no place kept for it.
  const others = list.shutOut.filter((each) => each !== identity);
  return {
    ...list,
    counter: list.counter + 1,
    computers: list.computers.filter((each) => each.identity !== identity),
    shutOut: [...others.slice(0, MAX_ON_LIST - 1), identity].toSorted(),
  };
}

interface KeepOptions {
  isKept: (person: string) => boolean;
  /** These stay whatever happens. */
  isClose: (person: string) => boolean;
}

type Person = [person: string, devices: PersonDevices];

function charsOf([, devices]: Person): number {
  const texts = [...devices.lists, ...devices.proofs, ...Object.values(devices.words)];
  return texts.reduce((sum, { signed }) => sum + keyOf(signed).length, 0);
}

function charsOfAll(people: readonly Person[]): number {
  return people.reduce((sum, each) => sum + charsOf(each), 0);
}

/** Those that fit together. Who has the most goes first: a few with very long texts push out nobody else. */
function thatFit(people: readonly Person[]): Person[] {
  let left = charsOfAll(people);
  const dropped = new Set<Person>();
  for (const each of people.toSorted((one, two) => charsOf(two) - charsOf(one))) {
    if (left <= MAX_STRANGERS_CHARS) break;
    dropped.add(each);
    left -= charsOf(each);
  }
  return people.filter((each) => !dropped.has(each));
}

/** Without the people this device has nothing to do with any more, once there are too many or they say too much. */
export function withoutStrangers(known: KnownDevices, options: KeepOptions): KnownDevices {
  const all = Object.entries(known);
  if (all.length <= MAX_PEOPLE && charsOfAll(all) <= MAX_STRANGERS_CHARS) return known;
  const kept = all.filter(([person]) => options.isKept(person));
  const close = kept.filter(([person]) => options.isClose(person));
  // An album can list any number of people who do not exist.
  const others = kept.filter(([person]) => !options.isClose(person));
  const room = Math.max(0, MAX_PEOPLE - close.length);
  return Object.fromEntries([...close, ...thatFit(others.slice(0, room))]);
}

/**
 * The list that settles two under one counter, or one that lacks a shut-out: a phone put back from an old
 * copy signs under a counter it used before. Undefined when there is nothing to settle.
 */
export function settledList(
  known: KnownDevices,
  options: PersonOptions,
): DeviceListText | undefined {
  const lists = known[options.person]?.lists ?? [];
  const list = listNow(known, options);
  const isShutOutSaid = lists.every(({ said }) => {
    return list.shutOut.every((identity) => said.shutOut.includes(identity));
  });
  const isSettled = lists.length === 1 && isShutOutSaid;
  if (lists.length === 0 || isSettled) return undefined;
  return { ...list, counter: list.counter + 1 };
}

export function devicesToJson(known: KnownDevices): unknown {
  const people = Object.keys(known).map((person) => {
    return { ...bundleOf(known, { person }), shutOut: known[person]?.shutOut };
  });
  return { version: 1, people };
}

/** The saved file; undefined when it has another shape. */
export function devicesFromJson(parsed: unknown, options: KnowOptions): KnownDevices | undefined {
  const people = readSavedPeople(parsed);
  if (people === undefined) return undefined;
  let known: KnownDevices = NO_DEVICES;
  for (const { bundle, shutOut } of people) {
    // A shut-out that no list says any more is only in the file.
    const started = { ...known, [bundle.person]: { ...NOTHING_KNOWN, shutOut } };
    // Only words of computers that a list named were saved.
    const wasNamed = bundle.words.flatMap((signed) => readMyPerson(signed, options)?.from ?? []);
    known = hearDevices(started, { ...options, bundle, wasNamed });
  }
  return known;
}
