/**
 * Friend links between phones: the phone that accepts a link finds the one that made it, both prove
 * that they know its secret, and from then on they meet on a topic of their own. Rules in
 * friend-links.ts; photo-store keeps the connections and topics. Decision in docs/adr/0010-friend-link.md.
 */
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
  mayComeBy,
  meetFriend,
  renewLink,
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
  /** 32 random bytes as 64 hex. */
  random(): string;
  /** Every open connection of a peer this version talks with, and who they say they are. */
  connections(): Identified[];
  send(conn: number, message: FriendLinkMessage): boolean;
  kept: KeptJsonFile<FriendLinks>;
  /** Saves a friend. False when it could not be saved. */
  addFriend(friend: NewFriend): Promise<boolean>;
  isBlocked(identity: string): boolean;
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
  /** Who became a friend through it, newest last. */
  cameBy: readonly string[];
}

export interface FriendLinkMessages {
  /** The friend list is read and the connections are open. */
  start(): void;
  /** This phone's link; made at the first call. */
  link(): FriendLinkShown;
  /** Ends the link and makes another. */
  renew(): FriendLinkShown;
  accepted(): readonly AcceptedLink[];
  /** False when too many accepts wait already. */
  accept(link: Omit<AcceptedLink, "state">): boolean;
  forget(options: { secret: string }): void;
  /** Whether this phone is the one that made the link with this fingerprint. */
  isOwn(link: MadeLink): boolean;
  friendGone(options: { identity: string }): void;
  /** The connection of `identity` just said who it is. */
  meet(identity: string): void;
  hear(message: FriendLinkMessage, options: ProvenSender): Promise<void>;
  close(): void;
}

interface FingerprintOptions {
  secret: string;
  identity: string;
}

interface ProofOptions {
  secret: string;
  from: string;
  to: string;
}

/** Tells who made a link to whoever meets them, and nobody else: it cannot be turned back into an identity. */
function fingerprintText(options: FingerprintOptions): string {
  return `justus-friend-owner/v1:${options.secret}:${options.identity}`;
}

/** Only somebody with the link can make it, and it is good for these two people in this direction only. */
function proofText(options: ProofOptions): string {
  return `justus-friend-proof/v1:${options.secret}:${options.from}:${options.to}`;
}

export function createFriendLinkMessages(ports: FriendLinkPorts): FriendLinkMessages {
  /** The topics joined now. */
  const served = new Set<string>();
  let timer: ReturnType<typeof setInterval> | undefined;
  let isStarted = false;

  function topicOf(secret: string): string {
    return ports.digest(`justus-friend/v1:${secret}`);
  }

  function proofOf(options: ProofOptions): string {
    return ports.digest(proofText(options));
  }

  function isConnected(identity: string): boolean {
    return ports.connections().some((each) => each.identity === identity);
  }

  function ownerOf(link: MadeLink): Identified | undefined {
    const { secret, owner } = link;
    return ports.connections().find(({ identity }) => {
      return ports.digest(fingerprintText({ secret, identity })) === owner;
    });
  }

  /** The topics to be on: of links, and of friends. */
  function topicsNow(): Map<string, () => boolean> {
    const { accepted, meetings } = ports.kept.load();
    const topics = new Map<string, () => boolean>();
    for (const secret of secretsServed(ports.kept.load())) {
      const waiting = accepted.find((each) => each.secret === secret && each.state === "waiting");
      // Whoever comes for this phone's own link finds it: there is nobody to look for.
      topics.set(topicOf(secret), () => waiting === undefined || ownerOf(waiting) !== undefined);
    }
    for (const [identity, each] of Object.entries(meetings)) {
      for (const topic of each) topics.set(topic, () => isConnected(identity));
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
  }

  function save(next: FriendLinks): void {
    ports.kept.save(next);
    serveTopics();
    sendAcceptsOften();
    ports.changed();
  }

  /** Sends every accept that waits to the phone that made its link, when that one is connected. */
  function sendAccepts(): void {
    for (const link of ports.kept.load().accepted) {
      if (link.state !== "waiting") continue;
      const owner = ownerOf(link);
      if (owner === undefined) continue;
      const { secret } = link;
      const proof = proofOf({ secret, from: ports.ownIdentity(), to: owner.identity });
      const topic = topicOf(secret);
      const isSent = ports.send(owner.conn, {
        kind: "friendAccept",
        topic,
        proof,
        name: ports.ownName(),
      });
      ports.log("friendLink.accept", { owner: short(owner.identity), isSent });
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

  function shown(): FriendLinkShown {
    const { link } = ports.kept.load();
    if (link === undefined) return renew();
    const { secret, cameBy } = link;
    const owner = ports.digest(fingerprintText({ secret, identity: ports.ownIdentity() }));
    return { secret, owner, name: ports.ownName(), cameBy };
  }

  function renew(): FriendLinkShown {
    save(renewLink(ports.kept.load(), { secret: ports.random() }));
    return shown();
  }

  /** Somebody accepted a link of this phone. */
  async function hearAccept(
    message: Extract<FriendLinkMessage, { kind: "friendAccept" }>,
    from: ProvenSender,
  ): Promise<void> {
    const { conn, sender } = from;
    const { link, off, meetings } = ports.kept.load();
    const secret = [...(link ? [link.secret] : []), ...off].find((each) => {
      return topicOf(each) === message.topic;
    });
    const own = ports.ownIdentity();
    if (secret === undefined || message.proof !== proofOf({ secret, from: sender, to: own })) {
      ports.log("friendLink.ignored", { sender: short(sender), reason: "proof" });
      return;
    }
    const answer = { topic: message.topic, proof: proofOf({ secret, from: own, to: sender }) };
    // Friends already, also through a link that is off since: their phone missed the answer.
    const meeting = meetings[sender]?.[0];
    if (meeting !== undefined) {
      ports.send(conn, { kind: "friendConfirmed", ...answer, meeting });
      return;
    }
    const isOpen = link !== undefined && link.secret === secret;
    const mayCome = isOpen && mayComeBy(link, { identity: sender });
    if (!mayCome || ports.isBlocked(sender)) {
      ports.send(conn, { kind: "friendLinkOff", ...answer });
      return;
    }
    if (!(await ports.addFriend({ identity: sender, name: message.name }))) return;
    const now = ports.kept.load();
    // The person renewed the link or removed them while the friend was saved.
    if (now.link?.secret !== secret || !mayComeBy(now.link, { identity: sender })) return;
    const topic = now.meetings[sender]?.[0] ?? ports.random();
    save(friendCame(now, { identity: sender, topic }));
    ports.log("friendLink.friend", { friend: short(sender) });
    ports.send(conn, { kind: "friendConfirmed", ...answer, meeting: topic });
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
    const { secret, owner, name } = link;
    const isOwner = ports.digest(fingerprintText({ secret, identity: sender })) === owner;
    const proof = proofOf({ secret, from: sender, to: ports.ownIdentity() });
    if (!isOwner || message.proof !== proof) {
      ports.log("friendLink.ignored", { sender: short(sender), reason: "owner" });
      return;
    }
    if (message.kind === "friendLinkOff") {
      save(settleAccept(ports.kept.load(), { secret, state: "linkOff" }));
      return;
    }
    if (!(await ports.addFriend({ identity: sender, name }))) return;
    const now = ports.kept.load();
    // Taken back while the friend was saved: they are friends by now, and the answer is here.
    const met = meetFriend(now, { identity: sender, topic: message.meeting });
    save(settleAccept(met, { secret, state: "friends" }));
    ports.log("friendLink.friend", { friend: short(sender) });
  }

  return {
    start() {
      isStarted = true;
      serveTopics();
      sendAcceptsOften();
      sendAccepts();
    },
    link: shown,
    renew,
    accepted: () => ports.kept.load().accepted,
    accept(link) {
      const next = acceptLink(ports.kept.load(), link);
      if (next === undefined) return false;
      save(next);
      sendAccepts();
      return true;
    },
    forget(options) {
      save(forgetAccept(ports.kept.load(), options));
    },
    isOwn(link) {
      const { secret, owner } = link;
      return ports.digest(fingerprintText({ secret, identity: ports.ownIdentity() })) === owner;
    },
    friendGone(options) {
      save(friendGone(ports.kept.load(), options));
    },
    meet(identity) {
      const isAwaited = ports.kept.load().accepted.some((link) => {
        return link.state === "waiting" && ownerOf(link)?.identity === identity;
      });
      if (isAwaited) sendAccepts();
    },
    hear(message, options) {
      return message.kind === "friendAccept"
        ? hearAccept(message, options)
        : hearAnswer(message, options);
    },
    close() {
      clearInterval(timer);
      timer = undefined;
      isStarted = false;
    },
  };
}
