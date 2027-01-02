/** Where this phone stands with everyone in its albums, for the Peers page. */
import type { Clock } from "@mantaq/core";
import type { Peer, PeersReport, PeerTraffic } from "@justus/core";
import type { ConnTraffic, PeerWatch, TrailStep } from "../ports/peer-watch";
import { type Contact, peopleOf, type Person } from "./contacts";
import {
  linkClosed,
  linkOf,
  linkOpened,
  type PeerLinkActor,
  peerLinkMachine,
  phoneFound,
  phoneNotFound,
  TRY_LIMIT_MS,
  tryDropped,
  tryFailed,
  tryStarted,
} from "./peer-link-machine";
import { createPhoneOwners, type PhoneOwners, troubleOf } from "./trail";

/** People are read again after this long: an album changes rarely, and each read opens its lists. */
export const CONTACTS_KEPT_MS = 5_000;
/** Somebody who is not connected is looked for again this often. */
export const LOOK_AGAIN_MS = 120_000;
/** Steps kept to tell of somebody met on the page for the first time what happened before. */
export const MOST_STEPS = 300;
/** An answer counts as new this long. */
export const ANSWER_FRESH_MS = 5_000;
export const MOST_ANSWERS = 24;
/** Looks started by one report, so that many people do not all search at once. */
export const LOOKS_AT_ONCE = 3;
/** Looks started within {@link LOOKS_WINDOW_MS}: with hundreds of people away, the phone must not search without end. */
export const MOST_LOOKS = 20;
export const LOOKS_WINDOW_MS = 60_000;
/** A report waits this long for the albums to be read, then speaks of the people of the last read. */
export const READ_WAIT_MS = 2_000;
/** Drawn as dots, so more say nothing. */
export const MOST_KNOWN = 120;
/** One reply holds about 64 KB. */
export const MOST_PEERS = 150;

export interface PeerLinksDeps {
  watch: PeerWatch;
  /** Everyone in this phone's albums but this phone, once per album, and this person's computers. */
  contacts(): Promise<Contact[]>;
  /** Asks the network once who announces themselves on `topic`. */
  lookFor(topic: string): void;
  now(): number;
  /** The machines' clock: real time by default. */
  clock?: Clock;
}

export interface PeerLinks {
  report(): Promise<PeersReport>;
  /** Stops every machine; a later step changes nothing. */
  close(): void;
}

/**
 * Follows the network's steps from the start, with one {@link peerLinkMachine} for each person in an album. Somebody met
 * for the first time gets the kept steps, so the page knows what happened before it opened. A report also looks again
 * for who is not connected.
 */
export function createPeerLinks(deps: PeerLinksDeps): PeerLinks {
  const state: LinkState = {
    deps,
    owners: createPhoneOwners(),
    entries: new Map(),
    people: [],
    steps: [],
    answers: [],
    closed: false,
  };
  deps.watch.onTrail((step) => takeStep(state, step));
  return {
    report: () => reportOf(state),
    close: () => closeAll(state),
  };
}

/** One machine per person, with what the phone knows of them. */
interface PeerEntry {
  person: Person;
  actor: PeerLinkActor;
  /** Whether an open connection is theirs, as last told to the machine. */
  connected: boolean;
  /** When they were last looked for. Unset before the first look. */
  lookedAt?: number;
  /** Those of their `lookTopics` whose last search named no phone that can be theirs. */
  emptyTopics: Set<string>;
  /** The phone the machine was last told of without knowing whose it is. */
  guessedPhone?: string;
}

/** One node's answer to a search. */
interface Answer {
  node: string;
  at: number;
}

/** One step of the network, and when it was. */
interface KeptStep {
  step: TrailStep;
  at: number;
}

/** Everything the links keep between steps. */
interface LinkState {
  deps: PeerLinksDeps;
  owners: PhoneOwners;
  entries: Map<string, PeerEntry>;
  /** The people of the last read, in the order of `peopleOf`. */
  people: Person[];
  /** The last `MOST_STEPS` steps that are not answers, oldest first. */
  steps: KeptStep[];
  /** The newest first. */
  answers: Answer[];
  /** When the last read ended. */
  readAt?: number;
  /** The read under way; reports at once wait for the same one. */
  inFlight?: Promise<void>;
  closed: boolean;
}

/** An event the machine of one person can take. */
type PeerLinkNews = Parameters<PeerLinkActor["send"]>[0];

interface EntryOptions {
  entry: PeerEntry;
}

interface TellStepOptions extends EntryOptions {
  step: TrailStep;
}

/** The open connections of one report, with the owners that say whose they are. */
interface TrafficOptions {
  traffic: ConnTraffic[];
}

interface TrafficView {
  traffic: ConnTraffic[];
  owners: PhoneOwners;
}

/** Notes an answer, or gives the other steps to the owners and to the machines they are about. */
function takeStep(state: LinkState, step: TrailStep): void {
  if (state.closed) return;
  if (step.type === "answered") {
    noteAnswer(state, { node: step.node, at: state.deps.now() });
    return;
  }
  state.owners.noteStep(step);
  keepStep(state, step);
  refreshLinks(state);
  for (const entry of state.entries.values()) tellStep(state, { entry, step });
}

/** Keeps the newest answer of each node, and only the newest `MOST_ANSWERS`. */
function noteAnswer(state: LinkState, answer: Answer): void {
  const others = state.answers.filter((kept) => kept.node !== answer.node);
  state.answers = [answer, ...others].slice(0, MOST_ANSWERS);
}

/** Keeps a step for people who appear later, and forgets the oldest beyond `MOST_STEPS`. */
function keepStep(state: LinkState, step: TrailStep): void {
  state.steps.push({ step, at: state.deps.now() });
  if (state.steps.length > MOST_STEPS) state.steps.shift();
}

/** Tells the machine of one person what a step means for them, or nothing when the step is not about them. */
function tellStep(state: LinkState, options: TellStepOptions): void {
  const { entry, step } = options;
  const { owners } = state;
  const { person } = entry;
  if (step.type === "answered") return;
  if (step.type === "lookedUp") {
    if (!person.lookTopics.includes(step.topic)) return;
    if (step.phones.every((peerKey) => owners.isOfAnother(peerKey, { person }))) {
      entry.emptyTopics.add(step.topic);
    } else entry.emptyTopics.delete(step.topic);
    if (entry.emptyTopics.size < person.lookTopics.length) return;
    entry.guessedPhone = undefined;
    entry.actor.send(phoneNotFound.create());
    return;
  }
  if (!owners.mayBePhoneOf(step.peerKey, { person })) return;
  if (step.type === "found") entry.emptyTopics.clear();
  if (!owners.isPhoneOf(step.peerKey, { person })) entry.guessedPhone = step.peerKey;
  entry.actor.send(newsOf(step));
}

/** What a step about somebody's phone is to their machine. */
function newsOf(step: Extract<TrailStep, { peerKey: string }>): PeerLinkNews {
  switch (step.type) {
    case "found":
      return phoneFound.create();
    case "dialing":
      return tryStarted.create();
    case "dialFailed":
      return tryFailed.create({ trouble: troubleOf(step.why) });
    case "dialDropped":
      return tryDropped.create();
  }
}

/** A phone taken for theirs proved to be somebody else's: how that try went says nothing of them. */
function dropWrongGuess(state: LinkState, options: EntryOptions): void {
  const { entry } = options;
  const { guessedPhone, person } = entry;
  if (guessedPhone === undefined) return;
  if (!state.owners.isOfAnother(guessedPhone, { person })) return;
  entry.guessedPhone = undefined;
  entry.actor.send(tryDropped.create());
}

/** Reads the network's open connections, and tells each machine whether one of them is theirs. */
function refreshLinks(state: LinkState): ConnTraffic[] {
  const traffic = state.deps.watch.traffic();
  state.owners.noteTraffic(traffic);
  forgetSteps(state, { traffic });
  for (const entry of state.entries.values()) {
    const connected = traffic.some((conn) =>
      state.owners.isPhoneOf(conn.peerKey, { person: entry.person }),
    );
    dropWrongGuess(state, { entry });
    if (connected === entry.connected) continue;
    entry.connected = connected;
    entry.emptyTopics.clear();
    entry.actor.send(connected ? linkOpened.create() : linkClosed.create());
  }
  return traffic;
}

interface ForgetStepsOptions {
  traffic: ConnTraffic[];
}

interface IsStillTrueOptions {
  now: number;
}

/** What went wrong with a phone before it connected is over. */
function forgetSteps(state: LinkState, options: ForgetStepsOptions): void {
  const open = new Set(options.traffic.map(({ peerKey }) => peerKey));
  state.steps = state.steps.filter(({ step }) => !("peerKey" in step && open.has(step.peerKey)));
}

/** A try that began long ago is over, however it ended: only how a try ended is worth telling later. */
function isStillTrue(kept: KeptStep, options: IsStillTrueOptions): boolean {
  const isOfTry = kept.step.type === "found" || kept.step.type === "dialing";
  return !isOfTry || options.now - kept.at <= TRY_LIMIT_MS;
}

/** Starts a machine for a new person, and gives it every kept step about them, oldest first. */
function startEntry(state: LinkState, person: Person): void {
  const actor = peerLinkMachine.create({ clock: state.deps.clock });
  const entry: PeerEntry = { person, actor, connected: false, emptyTopics: new Set() };
  state.entries.set(person.id, entry);
  refreshLinks(state);
  const now = state.deps.now();
  const kept = state.steps.filter((one) => isStillTrue(one, { now }));
  for (const { step } of kept) tellStep(state, { entry, step });
}

/** Starts a machine for each new person, and stops the machine of each one no longer in an album. */
function adoptPeople(state: LinkState): void {
  const wantedIds = new Set(state.people.map((person) => person.id));
  for (const [id, entry] of state.entries) {
    if (wantedIds.has(id)) continue;
    entry.actor.dispose();
    state.entries.delete(id);
  }
  for (const person of state.people) {
    const entry = state.entries.get(person.id);
    if (entry) entry.person = person;
    else startEntry(state, person);
  }
}

/** Reads the people again when the last read is old. Reports at once share one read. */
async function currentPeople(state: LinkState): Promise<void> {
  if (state.closed) return;
  const isFresh = state.readAt !== undefined && state.deps.now() - state.readAt < CONTACTS_KEPT_MS;
  if (isFresh) return;
  state.inFlight ??= readPeople(state).finally(() => {
    state.inFlight = undefined;
  });
  // Before the first read there is nobody to speak of, and saying "nobody" would be wrong.
  if (state.readAt === undefined) return state.inFlight;
  await Promise.race([state.inFlight, new Promise((done) => setTimeout(done, READ_WAIT_MS))]);
}

/** Reads the contacts. A read that fails keeps the people of the last read; the first one must work. */
function readPeople(state: LinkState): Promise<void> {
  function done(contacts?: Contact[]): void {
    if (contacts && !state.closed) state.people = peopleOf(contacts);
    state.readAt = state.deps.now();
  }
  const isFirst = state.readAt === undefined;
  return state.deps.contacts().then(done, isFirst ? undefined : () => done());
}

/** Looks for a few of those who are not connected and were not looked for within `LOOK_AGAIN_MS`. */
function lookAgain(state: LinkState): void {
  const now = state.deps.now();
  const entries = [...state.entries.values()];
  const recent = entries.filter(
    ({ lookedAt }) => lookedAt !== undefined && now - lookedAt < LOOKS_WINDOW_MS,
  );
  const missing = entries.filter(
    ({ connected, lookedAt }) =>
      !connected && (lookedAt === undefined || now - lookedAt >= LOOK_AGAIN_MS),
  );
  missing.sort((one, other) => (one.lookedAt ?? 0) - (other.lookedAt ?? 0));
  const room = Math.max(0, Math.min(LOOKS_AT_ONCE, MOST_LOOKS - recent.length));
  for (const entry of missing.slice(0, room)) {
    entry.lookedAt = now;
    for (const topic of entry.person.lookTopics) state.deps.lookFor(topic);
  }
}

/** The report at this moment, from the machines and the given open connections. */
function buildReport(state: LinkState, options: TrafficOptions): PeersReport {
  const now = state.deps.now();
  const answered: { node: string; at: number }[] = [];
  for (const answer of state.answers) {
    if (now - answer.at > ANSWER_FRESH_MS) continue;
    answered.push({ node: answer.node, at: answer.at });
  }
  return {
    now,
    isOnline: state.deps.watch.isOnline(),
    known: state.deps.watch.knownNodes().slice(0, MOST_KNOWN),
    answered,
    peers: peersOf(state, options),
  };
}

/** The peers in the order of the people, at most `MOST_PEERS`. */
function peersOf(state: LinkState, options: TrafficOptions): Peer[] {
  const peers: Peer[] = [];
  for (const person of state.people) {
    if (peers.length >= MOST_PEERS) break;
    const entry = state.entries.get(person.id);
    if (entry) peers.push(peerOf(entry, { traffic: options.traffic, owners: state.owners }));
  }
  return peers;
}

/** One peer: their name and albums, where the link stands, and traffic only while connected. */
function peerOf(entry: PeerEntry, options: TrafficView): Peer {
  const { person } = entry;
  const peer: Peer = {
    id: person.id,
    name: person.name,
    albums: person.albums,
    ...(person.isOwnComputer && { isOwnComputer: true }),
    ...(person.isPhone && { isPhone: true }),
    link: linkOf(entry.actor),
  };
  if (entry.connected) peer.traffic = trafficOf(person, options);
  return peer;
}

/** The bytes over the open connections that are this person's. */
function trafficOf(person: Person, options: TrafficView): PeerTraffic {
  const total: PeerTraffic = { received: 0, sent: 0 };
  for (const conn of options.traffic) {
    if (!options.owners.isPhoneOf(conn.peerKey, { person })) continue;
    total.received += conn.received;
    total.sent += conn.sent;
  }
  return total;
}

/** Brings the people, the machines and the connections up to date, then builds the report. */
async function reportOf(state: LinkState): Promise<PeersReport> {
  await currentPeople(state);
  if (!state.closed) adoptPeople(state);
  const traffic = refreshLinks(state);
  lookAgain(state);
  return buildReport(state, { traffic });
}

/** Stops every machine and forgets the people. */
function closeAll(state: LinkState): void {
  state.closed = true;
  for (const entry of state.entries.values()) entry.actor.dispose();
  state.entries.clear();
  state.people = [];
}
