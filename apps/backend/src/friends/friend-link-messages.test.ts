import { createHash } from "node:crypto";
import { afterEach, beforeEach, expect, it, vi } from "vite-plus/test";
import {
  ACCEPT_AGAIN_MS,
  createFriendLinkMessages,
  type FriendLinkMessage,
  type FriendLinkMessages,
} from "./friend-link-messages";
import {
  type FriendLinks,
  friendLinksFromJson,
  friendLinksToJson,
  NO_FRIEND_LINKS,
} from "./friend-links";

function key(seed: number): string {
  return seed.toString(16).padStart(64, "0");
}

function sha256(text: string): string {
  return createHash("sha256").update(text).digest("hex");
}

interface Phone {
  identity: string;
  name: string;
  links: FriendLinkMessages;
  topics: Set<string>;
  friends: Map<string, string>;
  blocked: Set<string>;
  heard: FriendLinkMessage[];
  saved: () => FriendLinks;
}

interface PhoneOptions {
  identity: string;
  saved?: FriendLinks;
}

interface ByOptions {
  by: Phone;
}

/** Phones that are on. Two can talk only while they are on a topic both have joined, as over a swarm. */
const phones = new Map<string, Phone>();
let randoms = 0x100;

function meetsOf(phone: Phone): Phone[] {
  return [...phones.values()].filter((other) => {
    return other !== phone && [...other.topics].some((topic) => phone.topics.has(topic));
  });
}

function phoneOf(name: string, options: PhoneOptions): Phone {
  const { identity } = options;
  let saved = options.saved ?? NO_FRIEND_LINKS;
  const topics = new Set<string>();
  const friends = new Map<string, string>();
  const blocked = new Set<string>();
  const heard: FriendLinkMessage[] = [];
  const links = createFriendLinkMessages({
    ownIdentity: () => identity,
    ownName: () => name,
    digest: sha256,
    random: () => key((randoms += 1)),
    connections: () =>
      meetsOf(phone).map((other) => ({
        conn: Number(`0x${other.identity}`),
        identity: other.identity,
      })),
    send(conn, message) {
      const other = phones.get(key(conn));
      if (other === undefined) return false;
      other.heard.push(message);
      void other.links.hear(message, { conn: Number(`0x${identity}`), sender: identity });
      return true;
    },
    kept: {
      load: () => saved,
      save(next) {
        const read = friendLinksFromJson(JSON.parse(JSON.stringify(friendLinksToJson(next))));
        if (read === undefined) throw new Error("the saved file cannot be read back");
        saved = read;
      },
    },
    addFriend(friend) {
      friends.set(friend.identity, friend.name);
      return Promise.resolve(true);
    },
    isBlocked: (each) => blocked.has(each),
    serveTopic: (topic) => void topics.add(topic),
    leaveTopic: (topic) => void topics.delete(topic),
    changed() {},
    log() {},
  });
  const phone = { identity, name, links, topics, friends, blocked, heard, saved: () => saved };
  phones.set(identity, phone);
  links.start();
  return phone;
}

function turnOff(phone: Phone): void {
  phone.links.close();
  phones.delete(phone.identity);
}

async function timePasses(ms = ACCEPT_AGAIN_MS): Promise<void> {
  await vi.advanceTimersByTimeAsync(ms);
}

function acceptLinkOf(phone: Phone, options: ByOptions): void {
  const { secret, owner, name } = phone.links.link();
  options.by.links.accept({ secret, owner, name });
}

function stateAt(phone: Phone): string | undefined {
  return phone.links.accepted().at(-1)?.state;
}

let anders: Phone;
let ben: Phone;

beforeEach(() => {
  vi.useFakeTimers({ now: 1_000_000 });
  phones.clear();
  anders = phoneOf("Anders", { identity: key(0xa) });
  ben = phoneOf("Ben", { identity: key(0xb) });
});

afterEach(() => {
  for (const phone of phones.values()) phone.links.close();
  vi.useRealTimers();
});

it("makes both friends when the link is accepted, with each other's name", async () => {
  acceptLinkOf(anders, { by: ben });
  await timePasses();
  expect([...anders.friends]).toEqual([[ben.identity, "Ben"]]);
  expect([...ben.friends]).toEqual([[anders.identity, "Anders"]]);
  expect(stateAt(ben)).toBe("friends");
  expect(anders.links.link().cameBy).toEqual([ben.identity]);
});

it("puts both on one topic of their own, which is not the link's", async () => {
  acceptLinkOf(anders, { by: ben });
  await timePasses();
  const meeting = ben.saved().meetings[anders.identity];
  expect(meeting).toEqual(anders.saved().meetings[ben.identity]);
  // Ben is off the link's topic by now, so this one is all they share.
  expect([...ben.topics]).toEqual(meeting);
  expect(meetsOf(ben)).toEqual([anders]);
});

it("waits while the other phone is off, and makes both friends once it is on", async () => {
  const saved = (anders.links.link(), anders.saved());
  const { secret, owner, name } = anders.links.link();
  turnOff(anders);
  ben.links.accept({ secret, owner, name });
  await timePasses(60_000);
  expect(stateAt(ben)).toBe("waiting");
  anders = phoneOf("Anders", { identity: key(0xa), saved });
  await timePasses();
  expect(stateAt(ben)).toBe("friends");
});

it("says that a link is off after a new one was made", async () => {
  const old = anders.links.link();
  anders.links.renew();
  ben.links.accept({ secret: old.secret, owner: old.owner, name: old.name });
  await timePasses();
  expect(stateAt(ben)).toBe("linkOff");
  expect(anders.friends.size).toBe(0);
});

it("keeps friends friends when the link is renewed, also when their phone missed the answer", async () => {
  const before = ben.saved();
  acceptLinkOf(anders, { by: ben });
  const waiting = { ...before, accepted: ben.saved().accepted };
  await timePasses();
  anders.links.renew();
  turnOff(ben);
  ben = phoneOf("Ben", { identity: key(0xb), saved: waiting });
  await timePasses();
  expect(stateAt(ben)).toBe("friends");
});

it("lets nobody back in through a link after they were removed, but through a new one", async () => {
  acceptLinkOf(anders, { by: ben });
  await timePasses();
  anders.links.friendGone({ identity: ben.identity });
  anders.friends.clear();
  acceptLinkOf(anders, { by: ben });
  await timePasses();
  expect(stateAt(ben)).toBe("linkOff");
  expect(anders.friends.size).toBe(0);
  anders.links.renew();
  acceptLinkOf(anders, { by: ben });
  await timePasses();
  expect(stateAt(ben)).toBe("friends");
});

it("tells a blocked person only that the link is off", async () => {
  anders.blocked.add(ben.identity);
  acceptLinkOf(anders, { by: ben });
  await timePasses();
  expect(stateAt(ben)).toBe("linkOff");
  expect(anders.friends.size).toBe(0);
});

it("does not take somebody else with the link for who made it", async () => {
  const { secret, owner, name } = anders.links.link();
  turnOff(anders);
  // Kim has the link too, and answers in the place of Anders.
  const kim = phoneOf("Kim", { identity: key(0xc) });
  kim.links.accept({ secret, owner, name });
  ben.links.accept({ secret, owner, name });
  await timePasses();
  expect(kim.heard).toEqual([]);
  await ben.links.hear(
    {
      kind: "friendConfirmed",
      topic: sha256(`justus-friend/v1:${secret}`),
      proof: sha256(`justus-friend-proof/v1:${secret}:${kim.identity}:${ben.identity}`),
      meeting: key(1),
    },
    { conn: 0xc, sender: kim.identity },
  );
  expect(stateAt(ben)).toBe("waiting");
  expect(ben.friends.size).toBe(0);
});

it("answers nobody who does not have the link", async () => {
  const { secret } = anders.links.link();
  const topic = sha256(`justus-friend/v1:${secret}`);
  const accept = { kind: "friendAccept", topic, proof: key(5), name: "Ben" } as const;
  await anders.links.hear(accept, { conn: 0xb, sender: ben.identity });
  expect(ben.heard).toEqual([]);
  expect(anders.friends.size).toBe(0);
});

it("does not take an accept that somebody else passes on", async () => {
  const kim = phoneOf("Kim", { identity: key(0xc) });
  acceptLinkOf(anders, { by: ben });
  await timePasses();
  const [accept] = anders.heard;
  if (accept === undefined) throw new Error("Ben sent no accept");
  await anders.links.hear(accept, { conn: 0xc, sender: kim.identity });
  expect([...anders.friends.keys()]).toEqual([ben.identity]);
});

it("stops asking once an accept is taken back", async () => {
  const { secret, owner, name } = anders.links.link();
  const saved = anders.saved();
  turnOff(anders);
  ben.links.accept({ secret, owner, name });
  ben.links.forget({ secret });
  anders = phoneOf("Anders", { identity: key(0xa), saved });
  await timePasses();
  expect(anders.friends.size).toBe(0);
  expect([...ben.topics]).toEqual([]);
});

it("knows its own link", () => {
  const link = anders.links.link();
  expect(anders.links.isOwn(link)).toBe(true);
  expect(ben.links.isOwn(link)).toBe(false);
});

it("puts no identity in the link", () => {
  const { secret, owner, name } = anders.links.link();
  expect([secret, owner, name].join()).not.toContain(anders.identity);
});

it("keeps two people together who open each other's links at the same moment", async () => {
  acceptLinkOf(anders, { by: ben });
  acceptLinkOf(ben, { by: anders });
  await timePasses();
  expect([stateAt(anders), stateAt(ben)]).toEqual(["friends", "friends"]);
  // Neither is on a link of the other any more.
  anders.links.renew();
  ben.links.renew();
  expect(meetsOf(ben)).toEqual([anders]);
});

it("keeps two people together when one removed the other and lets them in again", async () => {
  acceptLinkOf(anders, { by: ben });
  await timePasses();
  anders.links.friendGone({ identity: ben.identity });
  expect(meetsOf(ben)).toEqual([]);
  anders.links.renew();
  acceptLinkOf(anders, { by: ben });
  await timePasses();
  expect(meetsOf(ben)).toEqual([anders]);
});
