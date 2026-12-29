/**
 * Friend links between phones: the phone that accepts a link finds the one that made it, both prove
 * that they know its secret, and from then on they meet on a topic of their own. Rules in
 * friend-links.ts; photo-store keeps the connections and topics. Decision in docs/adr/0010-friend-link.md.
 */
import { type AcceptedFriendLink, friendLinkOwnerText, type FriendsFull } from "@justus/core";
import type { KeptJsonFile } from "../kept-json-file";
import type { FriendMessage } from "../membership/records";
import { type P2pLog, short } from "../p2p-log";
import {
  type AcceptedLink,
  acceptLink,
  forgetAccept,
  friendCame,
  friendGone,
  type FriendLinks,
  isLinkFull,
  MAX_FRIENDS,
  mayComeBy,
  meetFriend,
  newcomerSeen,
  nextOffEnd,
  renewLink,
  replaceLink,
  secretsServed,
  settleAccept,
} from "./friend-links";

/** How often an accept is sent again on a connection that gave no answer. */
export const ACCEPT_AGAIN_MS = 10_000;

export type FriendLinkMessage = Extract<
  FriendMessage,
  { kind: "friendAccept" | "friendConfirmed" | "friendLinkOff" }
>;

interface Identified {
  conn: number;
  identity: string;
}

interface Connected extends Identified {
  /** They proved that they are who they say. */
  isProven: boolean;
}

interface ProvenSender {
  conn: number;
  sender: string;
}

type MadeLink = Pick<AcceptedLink, "secret" | "owner">;

interface NewFriend {
  identity: string;
  name: string;
}

export function isFriendLinkMessage(message: FriendMessage): message is FriendLinkMessage {
  const { kind } = message;
  return kind === "friendAccept" || kind === "friendConfirmed" || kind === "friendLinkOff";
}

export interface FriendLinkPorts {
  ownIdentity(): string;
  ownName(): string;
  /** 64 hex of a SHA-256 over the text. */
  digest(text: string): string;
  now(): number;
  /** 32 random bytes as 64 hex. */
  random(): string;
  /** Every open connection of a peer this version talks with, and who they say they are. */
  connections(): Connected[];
  /** Who the other end of the connection proved to be. */
  provenIdentity(conn: number): Promise<string | undefined>;
  send(conn: number, message: FriendLinkMessage): boolean;
  kept: KeptJsonFile<FriendLinks>;
  /** Saves a friend. False when it could not be saved. */
  addFriend(friend: NewFriend): Promise<boolean>;
  isFriend(identity: string): boolean;
  friendCount(): number;
  /** The person of the device is blocked. */
  isBlocked(identity: string): boolean;
  /** Every identity whose block also blocks this one, itself among them. */
  identitiesOf(identity: string): string[];
  /** Its person shut the device out: a lost phone, or a computer off their list. */
  isShutOut(identity: string): boolean;
  /** Whose device it is. The device itself when nobody is known. */
  personOf(identity: string): string;
  /** Another phone took this one's place, or the old phone refused it. Its links wait, as that can be undone. */
  isResting(): boolean;
  /** Joins the topic and looks for somebody there until `hasPeer`. */
  serveTopic(topic: string, options: { hasPeer: () => boolean }): void;
  leaveTopic(topic: string): void;
  /** The link, an accept or a friend changed. */
  changed(): void;
  log: P2pLog;
}

/** The link as the page shows it. `owner` is the fingerprint that goes into the link. */
export interface FriendLinkShown {
  secret: string;
  owner: string;
  name: string;
}

export interface FriendLinkMessages {
  /** Why nobody new gets in by this phone's link. */
  full(): FriendsFull | undefined;
  /** The friend list is read and the connections are open. */
  start(): void;
  /** This phone's link; made at the first call. None while the links rest. */
  link(): FriendLinkShown | undefined;
  /** Who came by the link that works now, also those removed since, by every identity of theirs: blocking one of them ends it. Nobody while the links rest. */
  heldBy(): readonly string[];
  /** Ends the link and makes another. None while the links rest. */
  renew(): FriendLinkShown | undefined;
  accepted(): readonly AcceptedFriendLink[];
  /** Who became a friend through this phone's link and was not shown to the person yet, oldest first. */
  newcomers(): readonly string[];
  newcomerSeen(options: { identity: string }): void;
  /** The friends this phone has a topic with, so it finds them without an album. */
  met(): readonly string[];
  /** False when too many accepts wait already. */
  accept(link: Omit<AcceptedLink, "state">): boolean;
  forget(options: { secret: string }): void;
  /** Whether this phone is the one that made the link with this fingerprint. */
  isOwn(link: MadeLink): boolean;
  friendGone(options: { identity: string }): void;
  /** Somebody became a friend, was blocked or was let back in, or this phone's place changed: the topics follow. */
  peopleChanged(): void;
  /** The connection of `identity` just said who it is. */
  meet(identity: string): void;
  hear(message: FriendLinkMessage, options: ProvenSender): Promise<void>;
  close(): void;
}

interface IdentityOptions {
  identity: string;
}

interface SecretOptions {
  secret: string;
}

interface ProofOptions {
  secret: string;
  from: string;
  to: string;
}

/** Only somebody with the link can make it, and it is good for these two people in this direction only. */
function proofText(options: ProofOptions): string {
  return `justus-friend-proof/v1:${options.secret}:${options.from}:${options.to}`;
}

/** Where two friends meet. Hashed: the other phone names `meeting`, and must not pick a topic this phone uses for something else. */
function meetingText(meeting: string): string {
  return `justus-friend-meeting/v1:${meeting}`;
}

export function createFriendLinkMessages(ports: FriendLinkPorts): FriendLinkMessages {
  /** The topics joined now. */
  const served = new Set<string>();
  /** Accepts on their way, by connection and link: a proof can take longer than the wait until the next try. */
  const sending = new Set<string>();
  /** Accepted links of people who are blocked here, by secret, until the person was told. Not saved: nothing waits for them. */
  const fromBlocked = new Map<string, AcceptedLink>();
  let timer: ReturnType<typeof setInterval> | undefined;
  /** Fires when the next link turned off has been off long enough to leave its topic. */
  let offTimer: ReturnType<typeof setTimeout> | undefined;
  let isStarted = false;

  function topicOf(secret: string): string {
    return ports.digest(`justus-friend/v1:${secret}`);
  }

  function proofOf(options: ProofOptions): string {
    return ports.digest(proofText(options));
  }

  function isConnected(identity: string): boolean {
    return ports.connections().some((each) => each.isProven && each.identity === identity);
  }

  /** Not blocked, and still a friend: a removal may not have been saved here. */
  function isMet(identity: string): boolean {
    return ports.isFriend(identity) && !ports.isBlocked(identity);
  }

  function isMadeBy(link: MadeLink, options: IdentityOptions): boolean {
    const { secret, owner } = link;
    return ports.digest(friendLinkOwnerText({ secret, identity: options.identity })) === owner;
  }

  /** Whether a friend made the link whom this phone finds already. An accept of it only makes sure that they still have this person as a friend, so nobody is shown that it waits. */
  function isOfFriend(link: MadeLink): boolean {
    const met = Object.keys(ports.kept.load().meetings);
    return met.some((identity) => isMet(identity) && isMadeBy(link, { identity }));
  }

  /** Who made the link is only known once they proved it: they are a friend by then. */
  function shownAccept(link: AcceptedLink): AcceptedFriendLink {
    if (link.state !== "friends") return link;
    const met = Object.keys(ports.kept.load().meetings);
    const identity = met.find((each) => isMadeBy(link, { identity: each }));
    return identity === undefined ? link : { ...link, identity };
  }

  /** The connections of who made the link. More than one when an old one is still open, or somebody only says so. */
  function ownersOf(link: MadeLink): Connected[] {
    return ports.connections().filter((each) => isMadeBy(link, each));
  }

  /** The topics to be on: of links, and of friends. */
  function topicsNow(): Map<string, () => boolean> {
    const { accepted, meetings } = ports.kept.load();
    const topics = new Map<string, () => boolean>();
    const secrets = ports.isResting() ? [] : secretsServed(ports.kept.load(), { now: ports.now() });
    for (const secret of secrets) {
      const waiting = accepted.find((each) => each.secret === secret && each.state === "waiting");
      // Whoever comes for this phone's own link finds it: there is nobody to look for.
      topics.set(topicOf(secret), () => {
        return waiting === undefined || ownersOf(waiting).some(({ isProven }) => isProven);
      });
    }
    for (const [identity, each] of Object.entries(meetings)) {
      if (!isMet(identity)) continue;
      for (const meeting of each) {
        topics.set(ports.digest(meetingText(meeting)), () => isConnected(identity));
      }
    }
    return topics;
  }

  function serveTopics(): void {
    if (!isStarted) return;
    const topics = topicsNow();
    for (const topic of served) {
      if (topics.has(topic)) continue;
      served.delete(topic);
      ports.leaveTopic(topic);
    }
    for (const [topic, hasPeer] of topics) {
      if (served.has(topic)) continue;
      served.add(topic);
      ports.serveTopic(topic, { hasPeer });
    }
    const left = nextOffEnd(ports.kept.load(), { now: ports.now() });
    clearTimeout(offTimer);
    offTimer = left === undefined ? undefined : setTimeout(serveTopics, left);
  }

  function linkHolders(): readonly string[] {
    const { link } = ports.kept.load();
    return link === undefined || ports.isResting() ? [] : [...link.cameBy, ...link.removed];
  }

  /** Who came by the link and was blocked still has it, and could tell by its topic when this phone is on. */
  function endLinkOfBlocked(): void {
    const { link } = ports.kept.load();
    if (!isStarted || link === undefined) return;
    if (!linkHolders().some((each) => ports.isBlocked(each))) return;
    saveOrLog(replaceLink(ports.kept.load(), { secret: ports.random() }));
  }

  /** For changes nobody waits for: the next start or change tries again. */
  function saveOrLog(next: FriendLinks): void {
    try {
      save(next);
    } catch (error: unknown) {
      ports.log("error", { where: "friendLink.save", err: String(error) });
    }
  }

  interface FromBlockedOptions {
    link: AcceptedLink;
  }

  /** The person accepted a link of somebody they blocked: nothing goes out, and they hear why. */
  function endFromBlocked(links: FriendLinks, options: FromBlockedOptions): void {
    const { link } = options;
    fromBlocked.set(link.secret, link);
    save(forgetAccept(links, link));
  }

  function save(next: FriendLinks): void {
    ports.kept.save(next);
    serveTopics();
    sendAcceptsOften();
    ports.changed();
  }

  interface AcceptOptions {
    receiver: Identified;
  }

  async function sendAccept(link: AcceptedLink, options: AcceptOptions): Promise<void> {
    const { conn, identity } = options.receiver;
    if ((await ports.provenIdentity(conn)) !== identity) return;
    const { secret } = link;
    const isWaiting = ports.kept.load().accepted.some((each) => {
      return each.secret === secret && each.state === "waiting";
    });
    if (!isWaiting || !isStarted || ports.isResting()) return;
    if (ports.isBlocked(identity)) {
      endFromBlocked(ports.kept.load(), { link });
      return;
    }
    const proof = proofOf({ secret, from: ports.ownIdentity(), to: identity });
    const topic = topicOf(secret);
    const accept = { kind: "friendAccept", topic, proof, name: ports.ownName() } as const;
    ports.log("friendLink.accept", {
      owner: short(identity),
      isSent: ports.send(conn, accept),
    });
  }

  /** Sends every accept that waits to the phone that made its link, on each of its connections. */
  function sendAccepts(): void {
    if (ports.isResting()) return;
    for (const link of ports.kept.load().accepted) {
      if (link.state !== "waiting") continue;
      for (const receiver of ownersOf(link)) {
        const id = `${receiver.conn}:${link.secret}`;
        if (sending.has(id)) continue;
        sending.add(id);
        void sendAccept(link, { receiver })
          .catch((error: unknown) => {
            ports.log("error", { where: "friendLink.accept", err: String(error) });
          })
          .finally(() => sending.delete(id));
      }
    }
  }

  /** A friend who is met only on the topic of the two has nobody else who asks them for proof. */
  function proveFriends(): void {
    if (!isStarted) return;
    const { meetings } = ports.kept.load();
    for (const { conn, identity, isProven } of ports.connections()) {
      const isAwaited = meetings[identity] !== undefined && isMet(identity);
      if (isProven || !isAwaited) continue;
      void ports.provenIdentity(conn).catch((error: unknown) => {
        ports.log("error", { where: "friendLink.prove", err: String(error) });
      });
    }
  }

  function sendAcceptsOften(): void {
    const isWaiting = ports.kept.load().accepted.some(({ state }) => state === "waiting");
    if (isWaiting && isStarted) {
      timer ??= setInterval(sendAccepts, ACCEPT_AGAIN_MS);
      return;
    }
    clearInterval(timer);
    timer = undefined;
  }

  function shown(): FriendLinkShown | undefined {
    if (ports.isResting()) return undefined;
    const { link } = ports.kept.load();
    if (link === undefined) return renew();
    const { secret } = link;
    const owner = ports.digest(friendLinkOwnerText({ secret, identity: ports.ownIdentity() }));
    return { secret, owner, name: ports.ownName() };
  }

  function full(): FriendsFull | undefined {
    if (ports.friendCount() >= MAX_FRIENDS) return "friends";
    const { link } = ports.kept.load();
    return link !== undefined && isLinkFull(link) ? "link" : undefined;
  }

  function renew(): FriendLinkShown | undefined {
    if (ports.isResting()) return undefined;
    save(renewLink(ports.kept.load(), { secret: ports.random(), now: ports.now() }));
    return shown();
  }

  /** Somebody accepted a link of this phone. */
  async function hearAccept(
    message: Extract<FriendLinkMessage, { kind: "friendAccept" }>,
    from: ProvenSender,
  ): Promise<void> {
    const { conn, sender } = from;
    const { link, off } = ports.kept.load();
    const secret = [...(link ? [link] : []), ...off]
      .map((each) => each.secret)
      .find((each) => {
        return topicOf(each) === message.topic;
      });
    const own = ports.ownIdentity();
    if (secret === undefined || message.proof !== proofOf({ secret, from: sender, to: own })) {
      ports.log("friendLink.ignored", { sender: short(sender), reason: "proof" });
      return;
    }
    const answer = { topic: message.topic, proof: proofOf({ secret, from: own, to: sender }) };
    if (!mayBeFriend(sender, { secret })) {
      ports.send(conn, { kind: "friendLinkOff", ...answer });
      return;
    }
    if (!(await ports.addFriend({ identity: sender, name: message.name }))) return;
    // The person removed or blocked them while the friend was saved: the next accept hears so.
    if (!isMet(sender)) return;
    const now = ports.kept.load();
    const known = now.meetings[sender]?.[0];
    const meeting = known ?? ports.random();
    if (known === undefined) {
      const isOpen = now.link?.secret === secret;
      save((isOpen ? friendCame : meetFriend)(now, { identity: sender, topic: meeting }));
      ports.log("friendLink.friend", { friend: short(sender) });
    }
    ports.send(conn, { kind: "friendConfirmed", ...answer, meeting });
  }

  /** Friends may come by a link that is off too: their phone missed the answer, or they were friends before links. */
  function mayBeFriend(sender: string, options: SecretOptions): boolean {
    if (ports.isBlocked(sender)) return false;
    if (ports.isFriend(sender)) return true;
    const { link, meetings } = ports.kept.load();
    const wasFriend = meetings[sender] !== undefined || link?.cameBy.includes(sender) === true;
    if (wasFriend) {
      // They were removed, but that was not saved here.
      save(friendGone(ports.kept.load(), { identity: sender }));
      return false;
    }
    if (ports.isShutOut(sender) || link?.secret !== options.secret) return false;
    // They hear that the link is off and ask for a new one, and the person reads why at their link.
    if (full() !== undefined) return false;
    return mayComeBy(link, { identity: sender, personOf: ports.personOf });
  }

  /** The phone that made a link answers this phone's accept. */
  async function hearAnswer(
    message: Exclude<FriendLinkMessage, { kind: "friendAccept" }>,
    from: ProvenSender,
  ): Promise<void> {
    const { sender } = from;
    const link = ports.kept.load().accepted.find(({ secret, state }) => {
      return state === "waiting" && topicOf(secret) === message.topic;
    });
    if (link === undefined) return;
    const { secret, name } = link;
    const proof = proofOf({ secret, from: sender, to: ports.ownIdentity() });
    if (!isMadeBy(link, { identity: sender }) || message.proof !== proof) {
      ports.log("friendLink.ignored", { sender: short(sender), reason: "owner" });
      return;
    }
    if (ports.isBlocked(sender)) {
      endFromBlocked(ports.kept.load(), { link });
      return;
    }
    const isStranger = ports.isShutOut(sender) && !ports.isFriend(sender);
    if (message.kind === "friendLinkOff" || isStranger) {
      save(settleAccept(ports.kept.load(), { secret, state: "linkOff" }));
      return;
    }
    // The friends list needs a name, also when the link had none.
    if (!(await ports.addFriend({ identity: sender, name: name || "New friend" }))) return;
    if (!isMet(sender)) return;
    const now = ports.kept.load();
    // Taken back while the friend was saved: they are friends by now, and the answer is here.
    const met = meetFriend(now, { identity: sender, topic: message.meeting });
    // The topic is an old one: they were friends on both phones, and there is nothing to show.
    const isNew = now.meetings[sender]?.includes(message.meeting) !== true;
    save(isNew ? settleAccept(met, { secret, state: "friends" }) : forgetAccept(met, { secret }));
    ports.log("friendLink.friend", { friend: short(sender) });
  }

  return {
    start() {
      isStarted = true;
      const links = ports.kept.load();
      // A link read without a time counts from now, and only a saved time runs on.
      if (links.off.length > 0) saveOrLog(links);
      endLinkOfBlocked();
      serveTopics();
      sendAcceptsOften();
      sendAccepts();
      proveFriends();
    },
    full,
    link: shown,
    heldBy: () => [...new Set(linkHolders().flatMap(ports.identitiesOf))],
    renew,
    accepted() {
      const blocked = [...fromBlocked.values()].map(({ secret, owner, name }) => {
        return { secret, owner, name, state: "blocked" } as const;
      });
      const kept = ports.kept.load().accepted.filter((link) => {
        return link.state !== "waiting" || !isOfFriend(link);
      });
      return [...kept.map(shownAccept), ...blocked];
    },
    newcomers: () => ports.kept.load().newcomers.filter((identity) => ports.isFriend(identity)),
    met: () => Object.keys(ports.kept.load().meetings),
    newcomerSeen(options) {
      ports.kept.save(newcomerSeen(ports.kept.load(), options));
    },
    accept(link) {
      const next = acceptLink(ports.kept.load(), link);
      if (next === undefined) return false;
      fromBlocked.delete(link.secret);
      save(next);
      sendAccepts();
      return true;
    },
    forget(options) {
      fromBlocked.delete(options.secret);
      save(forgetAccept(ports.kept.load(), options));
    },
    isOwn: (link) => isMadeBy(link, { identity: ports.ownIdentity() }),
    friendGone(options) {
      // Removed while this phone started, and added again before that was done.
      if (ports.isFriend(options.identity)) return;
      const links = ports.kept.load();
      // An accept of their link that still waits would bring them back.
      const accepted = links.accepted.filter((link) => !isMadeBy(link, options));
      save(friendGone({ ...links, accepted }, options));
    },
    peopleChanged() {
      endLinkOfBlocked();
      serveTopics();
      proveFriends();
    },
    meet(identity) {
      proveFriends();
      const isAwaited = ports.kept.load().accepted.some((link) => {
        return link.state === "waiting" && isMadeBy(link, { identity });
      });
      if (isAwaited) sendAccepts();
    },
    async hear(message, options) {
      if (ports.isResting()) return;
      return message.kind === "friendAccept"
        ? hearAccept(message, options)
        : hearAnswer(message, options);
    },
    close() {
      clearInterval(timer);
      timer = undefined;
      clearTimeout(offTimer);
      offTimer = undefined;
      isStarted = false;
    },
  };
}
