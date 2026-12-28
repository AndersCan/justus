/**
 * What this phone keeps of friend links: its own link, the ones it accepted, and where it meets each
 * friend. Pure: every change gives a new value, and a refused one gives back the same.
 * Decision in docs/adr/0010-friend-link.md.
 */
import { isHexKey, isTextJSON, parseAll } from "../membership/records";

/** How many links turned off are still answered: somebody who accepts one hears that it is off. */
export const MAX_LINKS_OFF = 20;
/** How long this phone stays on the topic of a link turned off. Whoever has the link can tell until then when the phone is on. */
export const OFF_LINK_MS = 7 * 24 * 60 * 60 * 1000;
/** How many accepts can wait at once. */
export const MAX_ACCEPTS = 50;
/** How many people one link lets in. Past it a new link is a tap away, so one that got around ends by itself. */
export const MAX_FRIENDS_PER_LINK = 100;
/** With this many friends no link adds another: this phone meets each on a topic of their own. */
export const MAX_FRIENDS = 500;
/** Two people who open each other's links at once each name a topic: both phones stay on both. */
export const MAX_TOPICS_PER_FRIEND = 2;

/** This phone's link. `cameBy`: who became a friend through it, newest last. `removed`: who does not get in through it again. */
export type OwnLink = { secret: string; cameBy: readonly string[]; removed: readonly string[] };

/** "waiting" until the owner's phone answers. */
export type AcceptState = "waiting" | "friends" | "linkOff";

/** A link this person accepted. `owner` is the fingerprint in the link, not an identity. */
export type AcceptedLink = {
  secret: string;
  owner: string;
  name: string;
  state: AcceptState;
};

/** A link turned off, and when. */
export type OffLink = { secret: string; at: number };

export type FriendLinks = {
  link?: OwnLink;
  /** Links turned off, newest first. */
  off: readonly OffLink[];
  accepted: readonly AcceptedLink[];
  /** Who became a friend through a link of this phone and was not shown to the person yet, oldest first. */
  newcomers: readonly string[];
  /** The topics this phone meets each friend on, by identity, newest first. */
  meetings: Readonly<Record<string, readonly string[]>>;
};

export const NO_FRIEND_LINKS: FriendLinks = { off: [], accepted: [], newcomers: [], meetings: {} };

interface SecretOptions {
  secret: string;
}

interface NowOptions {
  now: number;
}

interface RenewOptions extends SecretOptions, NowOptions {}

interface IdentityOptions {
  identity: string;
}

interface FriendMadeOptions extends IdentityOptions {
  /** The topic the two phones meet on. */
  topic: string;
}

interface SettleOptions extends SecretOptions {
  state: AcceptState;
}

/** A new link takes the place of the one before, which goes off. */
export function renewLink(links: FriendLinks, options: RenewOptions): FriendLinks {
  const { link, off } = links;
  const older = link === undefined ? off : [{ secret: link.secret, at: options.now }, ...off];
  return { ...replaceLink(links, options), off: older.slice(0, MAX_LINKS_OFF) };
}

/** The same, but the phone is off the topic of the one before at once, and tells nobody that it ended. */
export function replaceLink(links: FriendLinks, options: SecretOptions): FriendLinks {
  return { ...links, link: { secret: options.secret, cameBy: [], removed: [] } };
}

interface ComeByOptions extends IdentityOptions {
  /** Whose device it is: somebody removed is not taken back with another phone of theirs. */
  personOf: (identity: string) => string;
}

/** Whether somebody who proved that they know the link may become a friend by it. */
export function mayComeBy(link: OwnLink, options: ComeByOptions): boolean {
  const { identity, personOf } = options;
  const person = personOf(identity);
  return !link.removed.some((each) => each === identity || personOf(each) === person);
}

/** Whether the link let in as many people as it may. Those removed since count too, or they could come again and again. */
export function isLinkFull(link: OwnLink): boolean {
  return link.cameBy.length + link.removed.length >= MAX_FRIENDS_PER_LINK;
}

/** Somebody became a friend through this phone's link. */
export function friendCame(links: FriendLinks, options: FriendMadeOptions): FriendLinks {
  const { identity } = options;
  const others = links.newcomers.filter((each) => each !== identity);
  const newcomers = [...others, identity];
  const met = { ...meetFriend(links, options), newcomers };
  const { link } = met;
  if (link === undefined || link.cameBy.includes(identity)) return met;
  return { ...met, link: { ...link, cameBy: [...link.cameBy, identity] } };
}

/** The two phones meet on `topic` from now on. */
export function meetFriend(links: FriendLinks, options: FriendMadeOptions): FriendLinks {
  const { identity, topic } = options;
  const before = links.meetings[identity];
  const others = (before ?? []).filter((each) => each !== topic);
  const topics = [topic, ...others].slice(0, MAX_TOPICS_PER_FRIEND);
  return { ...links, meetings: { ...links.meetings, [identity]: topics } };
}

/** Somebody is no friend any more: no topic, and no way back through the link that works now. */
export function friendGone(links: FriendLinks, options: IdentityOptions): FriendLinks {
  const { identity } = options;
  const { link } = links;
  const { [identity]: _gone, ...meetings } = links.meetings;
  const { newcomers } = newcomerSeen(links, options);
  if (link === undefined) return { ...links, newcomers, meetings };
  const removed = [...new Set([...link.removed, identity])];
  const cameBy = link.cameBy.filter((each) => each !== identity);
  return { ...links, newcomers, meetings, link: { ...link, cameBy, removed } };
}

/** The person was shown who came. */
export function newcomerSeen(links: FriendLinks, options: IdentityOptions): FriendLinks {
  return { ...links, newcomers: links.newcomers.filter((each) => each !== options.identity) };
}

/** The person accepts a link, also again after it was off or they were friends before. The oldest settled one makes way. */
export function acceptLink(
  links: FriendLinks,
  accepted: Omit<AcceptedLink, "state">,
): FriendLinks | undefined {
  const others = links.accepted.filter(({ secret }) => secret !== accepted.secret);
  const settled = others.findIndex(({ state }) => state !== "waiting");
  const isFull = others.length >= MAX_ACCEPTS;
  if (isFull && settled === -1) return undefined;
  const kept = isFull ? others.toSpliced(settled, 1) : others;
  return { ...links, accepted: [...kept, { ...accepted, state: "waiting" }] };
}

/** The owner's phone answered an accept that waits. */
export function settleAccept(links: FriendLinks, options: SettleOptions): FriendLinks {
  const { secret, state } = options;
  return {
    ...links,
    accepted: links.accepted.map((each) => {
      return each.secret === secret && each.state === "waiting" ? { ...each, state } : each;
    }),
  };
}

/** The person takes an accept back, or has seen how it ended. */
export function forgetAccept(links: FriendLinks, options: SecretOptions): FriendLinks {
  return { ...links, accepted: links.accepted.filter(({ secret }) => secret !== options.secret) };
}

/** How long until the phone leaves the topic of a link turned off; undefined when it is on none. */
export function nextOffEnd(links: FriendLinks, options: NowOptions): number | undefined {
  const lately = links.off.filter(({ at }) => options.now - at < OFF_LINK_MS);
  if (lately.length === 0) return undefined;
  const ends = lately.map(({ at }) => at + OFF_LINK_MS - options.now);
  return Math.min(...ends, OFF_LINK_MS);
}

/** Every secret whose topic this phone is on: its own, those turned off lately, and those it waits on. */
export function secretsServed(links: FriendLinks, options: NowOptions): string[] {
  const lately = links.off.filter(({ at }) => options.now - at < OFF_LINK_MS);
  const waiting = links.accepted.filter(({ state }) => state === "waiting");
  return [
    ...(links.link === undefined ? [] : [links.link.secret]),
    ...lately.map(({ secret }) => secret),
    ...waiting.map(({ secret }) => secret),
  ];
}

function isKey(value: unknown): value is string {
  return typeof value === "string" && isHexKey(value);
}

function readKeys(value: unknown): string[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const keys: unknown[] = value;
  const read = keys.flatMap((key) => (isKey(key) ? [key] : []));
  return read.length === keys.length ? read : undefined;
}

/** One without a time, or with a time still to come, counts as turned off now: else it could stay for good. */
function readOffLink(value: unknown, options: NowOptions): OffLink | undefined {
  const { now } = options;
  if (isKey(value)) return { secret: value, at: now };
  if (!isTextJSON(value) || !isKey(value.secret)) return undefined;
  if (typeof value.at !== "number" || !Number.isFinite(value.at)) return undefined;
  return { secret: value.secret, at: Math.min(value.at, now) };
}

function readOff(value: unknown, options: NowOptions): OffLink[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const links: unknown[] = value;
  const read = links.flatMap((link) => readOffLink(link, options) ?? []);
  return read.length === links.length ? read : undefined;
}

function readOwnLink(value: unknown): OwnLink | undefined {
  if (!isTextJSON(value)) return undefined;
  const cameBy = readKeys(value.cameBy);
  const removed = readKeys(value.removed);
  const { secret } = value;
  if (cameBy === undefined || removed === undefined) return undefined;
  return isKey(secret) ? { secret, cameBy, removed } : undefined;
}

function isAcceptState(value: unknown): value is AcceptState {
  return value === "waiting" || value === "friends" || value === "linkOff";
}

interface SavedEntry {
  [field: string]: unknown;
}

function readAccepted(saved: SavedEntry): AcceptedLink | undefined {
  const { secret, owner, name, state } = saved;
  if (!isKey(secret) || !isKey(owner)) return undefined;
  if (typeof name !== "string" || !isAcceptState(state)) return undefined;
  return { secret, owner, name, state };
}

function readMeetings(value: unknown): Record<string, string[]> | undefined {
  if (!isTextJSON(value)) return undefined;
  const entries = Object.entries(value);
  const read = entries.flatMap(([identity, saved]) => {
    const topics = readKeys(saved);
    return isHexKey(identity) && topics !== undefined ? [[identity, topics] as const] : [];
  });
  return read.length === entries.length ? Object.fromEntries(read) : undefined;
}

/** The saved file; undefined when anything in it has another shape. */
export function friendLinksFromJson(parsed: unknown, options: NowOptions): FriendLinks | undefined {
  if (!isTextJSON(parsed) || parsed.version !== 1) return undefined;
  const link = readOwnLink(parsed.link);
  const off = readOff(parsed.off, options);
  const accepted = parseAll(parsed.accepted, { most: MAX_ACCEPTS, read: readAccepted });
  const newcomers = parsed.newcomers === undefined ? [] : readKeys(parsed.newcomers);
  const meetings = readMeetings(parsed.meetings);
  if (parsed.link !== undefined && link === undefined) return undefined;
  if (off === undefined || accepted === undefined) return undefined;
  if (newcomers === undefined || meetings === undefined) return undefined;
  return { ...(link === undefined ? {} : { link }), off, accepted, newcomers, meetings };
}

export function friendLinksToJson(links: FriendLinks): unknown {
  return { version: 1, ...links };
}
