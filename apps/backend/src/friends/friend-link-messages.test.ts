import { createHash } from "node:crypto";
import { afterEach, beforeEach, expect, it, vi } from "vite-plus/test";
import {
  ACCEPT_AGAIN_MS,
  createFriendLinkMessages,
  type FriendLinkMessage,
  type FriendLinkMessages,
  type FriendLinkShown,
} from "./friend-link-messages";
import {
  type FriendLinks,
  friendLinksFromJson,
  friendLinksToJson,
  MAX_FRIENDS,
  MAX_FRIENDS_PER_LINK,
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
  claims: string;
  links: FriendLinkMessages;
  topics: Set<string>;
  friends: Map<string, string>;
  blocked: Set<string>;
  /** Whose device it is, for the devices this phone knows are somebody's. */
  persons: Map<string, string>;
  /** The other phones of a person, for the people this phone knows more than one of. */
  otherPhones: Map<string, string[]>;
  /** Devices their person shut out: a lost phone, or a computer taken off the list. */
  shutOut: Set<string>;
  /** Another phone took its place, or it was refused. */
  isResting: boolean;
  /** A computer of somebody. It rests too. */
  isComputer: boolean;
  heard: FriendLinkMessage[];
  saved: () => FriendLinks;
}

interface PhoneOptions {
  identity: string;
  /** The identity it says it is, without proof. */
  claims?: string;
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
  const { identity, claims = identity } = options;
  let saved = options.saved ?? NO_FRIEND_LINKS;
  const topics = new Set<string>();
  const friends = new Map<string, string>();
  const blocked = new Set<string>();
  const persons = new Map<string, string>();
  const otherPhones = new Map<string, string[]>();
  const shutOut = new Set<string>();
  const heard: FriendLinkMessage[] = [];
  const links = createFriendLinkMessages({
    ownIdentity: () => identity,
    ownName: () => name,
    digest: sha256,
    now: () => Date.now(),
    random: () => key((randoms += 1)),
    connections: () =>
      meetsOf(phone).map((other) => ({
        conn: Number(`0x${other.identity}`),
        identity: other.claims,
        isProven: other.claims === other.identity,
      })),
    provenIdentity: (conn) => Promise.resolve(phones.get(key(conn))?.identity),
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
        const read = friendLinksFromJson(JSON.parse(JSON.stringify(friendLinksToJson(next))), {
          now: Date.now(),
        });
        if (read === undefined) throw new Error("the saved file cannot be read back");
        saved = read;
      },
    },
    addFriend(friend) {
      friends.set(friend.identity, friend.name);
      return Promise.resolve(true);
    },
    isFriend: (each) => friends.has(each),
    friendCount: () => friends.size,
    isBlocked: (each) => blocked.has(each),
    identitiesOf: (each) => [each, ...(otherPhones.get(each) ?? [])],
    isShutOut: (each) => shutOut.has(each),
    personOf: (each) => persons.get(each) ?? each,
    isResting: () => phones.get(identity)?.isResting ?? false,
    isComputer: () => phones.get(identity)?.isComputer ?? false,
    serveTopic: (topic) => void topics.add(topic),
    leaveTopic: (topic) => void topics.delete(topic),
    changed() {},
    log() {},
  });
  for (const each of Object.keys(saved.meetings)) friends.set(each, "Friend");
  const phone: Phone = {
    identity,
    claims,
    name,
    links,
    topics,
    friends,
    blocked,
    persons,
    otherPhones,
    shutOut,
    isResting: false,
    isComputer: false,
    heard,
    saved: () => saved,
  };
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

function linkOf(phone: Phone): FriendLinkShown {
  const link = phone.links.link();
  if (link === undefined) throw new Error("the phone has no link");
  return link;
}

function acceptLinkOf(phone: Phone, options: ByOptions): void {
  const { secret, owner, name } = linkOf(phone);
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
  expect([anders.links.newcomers(), ben.links.newcomers()]).toEqual([[ben.identity], []]);
});

it("tells who made the link once they are friends, and not before", async () => {
  acceptLinkOf(anders, { by: ben });
  expect(ben.links.accepted()[0]?.identity).toBeUndefined();
  await timePasses();
  expect(ben.links.accepted()[0]).toMatchObject({ state: "friends", identity: anders.identity });
});

it("puts both on one topic of their own, which is not the link's", async () => {
  acceptLinkOf(anders, { by: ben });
  await timePasses();
  const meeting = ben.saved().meetings[anders.identity];
  expect(meeting).toEqual(anders.saved().meetings[ben.identity]);
  // Ben is off the link's topic by now, so this one is all they share. The other phone names it, so it is hashed.
  expect([...ben.topics]).toEqual([sha256(`justus-friend-meeting/v1:${meeting?.[0]}`)]);
  expect(meetsOf(ben)).toEqual([anders]);
});

it("waits while the other phone is off, and makes both friends once it is on", async () => {
  const saved = (anders.links.link(), anders.saved());
  const { secret, owner, name } = linkOf(anders);
  turnOff(anders);
  ben.links.accept({ secret, owner, name });
  await timePasses(60_000);
  expect(stateAt(ben)).toBe("waiting");
  anders = phoneOf("Anders", { identity: key(0xa), saved });
  await timePasses();
  expect(stateAt(ben)).toBe("friends");
});

it("says that a link is off after a new one was made", async () => {
  const old = linkOf(anders);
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
  anders.friends.clear();
  anders.links.friendGone({ identity: ben.identity });
  acceptLinkOf(anders, { by: ben });
  await timePasses();
  expect(stateAt(ben)).toBe("linkOff");
  expect(anders.friends.size).toBe(0);
  anders.links.renew();
  acceptLinkOf(anders, { by: ben });
  await timePasses();
  expect(stateAt(ben)).toBe("friends");
});

it("keeps out the new phone of somebody who was removed", async () => {
  acceptLinkOf(anders, { by: ben });
  await timePasses();
  anders.friends.clear();
  anders.links.friendGone({ identity: ben.identity });
  const fresh = phoneOf("Ben", { identity: key(0xbb) });
  anders.persons.set(fresh.identity, ben.identity);
  acceptLinkOf(anders, { by: fresh });
  await timePasses();
  expect([stateAt(fresh), anders.friends.size]).toEqual(["linkOff", 0]);
});

it("makes no friend of a phone that its person shut out", async () => {
  anders.shutOut.add(ben.identity);
  acceptLinkOf(anders, { by: ben });
  await timePasses();
  expect([stateAt(ben), anders.friends.size]).toEqual(["linkOff", 0]);
});

it("tells a blocked person only that the link is off", async () => {
  anders.blocked.add(ben.identity);
  acceptLinkOf(anders, { by: ben });
  await timePasses();
  expect(stateAt(ben)).toBe("linkOff");
  expect(anders.friends.size).toBe(0);
});

it("lets in so many by one link, shows each of them, and then takes a new link", async () => {
  const strangers = Array.from({ length: MAX_FRIENDS_PER_LINK }, (_each, at) => key(0x5000 + at));
  for (const identity of strangers) {
    const stranger = phoneOf("Ben", { identity });
    acceptLinkOf(anders, { by: stranger });
    await timePasses(0);
    turnOff(stranger);
  }
  expect(anders.links.newcomers()).toEqual(strangers);
  // Taking them out again opens the link for nobody.
  const [first = ""] = strangers;
  anders.friends.delete(first);
  anders.links.friendGone({ identity: first });
  expect(anders.links.full()).toBe("link");
  acceptLinkOf(anders, { by: ben });
  await timePasses();
  expect([stateAt(ben), anders.friends.has(ben.identity)]).toEqual(["linkOff", false]);

  anders.links.renew();
  expect(anders.links.full()).toBeUndefined();
  acceptLinkOf(anders, { by: ben });
  await timePasses();
  expect([stateAt(ben), anders.friends.has(ben.identity)]).toEqual(["friends", true]);
  expect(meetsOf(ben)).toContain(anders);
});

it("adds nobody to a full friends list, and still gives a friend who is on it their topic", async () => {
  for (let at = 1; at < MAX_FRIENDS; at += 1) anders.friends.set(key(0x5000 + at), "Friend");
  acceptLinkOf(anders, { by: ben });
  await timePasses();
  expect([stateAt(ben), anders.links.full()]).toEqual(["friends", "friends"]);
  const kim = phoneOf("Kim", { identity: key(0xc) });
  acceptLinkOf(anders, { by: kim });
  const old = phoneOf("Old friend", { identity: key(0x5001) });
  acceptLinkOf(anders, { by: old });
  await timePasses();
  expect([stateAt(kim), anders.friends.has(kim.identity)]).toEqual(["linkOff", false]);
  expect([stateAt(old), meetsOf(old).includes(anders)]).toEqual(["friends", true]);
});

it("does not take somebody else with the link for who made it", async () => {
  const { secret, owner, name } = linkOf(anders);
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
  const { secret } = linkOf(anders);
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
  const { secret, owner, name } = linkOf(anders);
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
  const link = linkOf(anders);
  expect(anders.links.isOwn(link)).toBe(true);
  expect(ben.links.isOwn(link)).toBe(false);
});

it("puts no identity in the link", () => {
  const { secret, owner, name } = linkOf(anders);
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
  anders.friends.clear();
  anders.links.friendGone({ identity: ben.identity });
  expect(meetsOf(ben)).toEqual([]);
  anders.links.renew();
  acceptLinkOf(anders, { by: ben });
  await timePasses();
  expect(meetsOf(ben)).toEqual([anders]);
});

it("tells a friend who was blocked since that the link is off", async () => {
  acceptLinkOf(anders, { by: ben });
  await timePasses();
  anders.blocked.add(ben.identity);
  acceptLinkOf(anders, { by: ben });
  await timePasses();
  expect(stateAt(ben)).toBe("linkOff");
});

it("drops an accept when its maker was blocked while it waited", async () => {
  acceptLinkOf(anders, { by: ben });
  ben.blocked.add(anders.identity);
  await timePasses();
  expect(ben.friends.size).toBe(0);
  expect(ben.links.accepted()).toMatchObject([{ name: "Anders", state: "blocked" }]);
  expect(ben.saved().accepted).toEqual([]);
});

it("drops an accept that waits when its maker is removed from the friends", async () => {
  const saved = (anders.links.link(), anders.saved());
  const link = linkOf(anders);
  turnOff(anders);
  ben.friends.set(anders.identity, "Anders");
  ben.links.accept({ secret: link.secret, owner: link.owner, name: link.name });
  ben.friends.clear();
  ben.links.friendGone({ identity: anders.identity });
  anders = phoneOf("Anders", { identity: key(0xa), saved });
  await timePasses();
  expect(ben.friends.size).toBe(0);
});

it("keeps somebody out whose removal was not saved with the links", async () => {
  acceptLinkOf(anders, { by: ben });
  await timePasses();
  anders.friends.clear();
  acceptLinkOf(anders, { by: ben });
  await timePasses();
  expect([stateAt(ben), anders.friends.size, anders.saved().meetings]).toEqual(["linkOff", 0, {}]);
});

it("gives a friend from before links a topic, also through a link that is off", async () => {
  const old = linkOf(anders);
  anders.links.renew();
  anders.friends.set(ben.identity, "Ben from work");
  ben.links.accept({ secret: old.secret, owner: old.owner, name: old.name });
  await timePasses();
  expect(stateAt(ben)).toBe("friends");
  expect(meetsOf(ben)).toEqual([anders]);
  expect(anders.links.newcomers()).toEqual([]);
});

it("sends no accept to somebody who only says they made the link", async () => {
  const { secret, owner, name } = linkOf(anders);
  const kim = phoneOf("Kim", { identity: key(0xc), claims: anders.identity });
  kim.links.accept({ secret, owner: key(9), name });
  ben.links.accept({ secret, owner, name });
  await timePasses();
  expect(kim.heard).toEqual([]);
  expect(stateAt(ben)).toBe("friends");
});

it("tells of who came by a link until they were shown, also after a new link", async () => {
  acceptLinkOf(anders, { by: ben });
  await timePasses();
  anders.links.renew();
  const before = anders.links.newcomers();
  anders.links.newcomerSeen({ identity: ben.identity });
  expect([before, anders.links.newcomers()]).toEqual([[ben.identity], []]);
});

it("does not meet a friend who was blocked, until they are let back in", async () => {
  acceptLinkOf(anders, { by: ben });
  await timePasses();
  anders.links.renew();
  anders.blocked.add(ben.identity);
  anders.links.peopleChanged();
  expect(meetsOf(ben)).toEqual([]);
  anders.blocked.clear();
  anders.links.peopleChanged();
  expect(meetsOf(ben)).toEqual([anders]);
});

it("sends no accept to somebody who was blocked while they were off", async () => {
  const link = linkOf(anders);
  const saved = anders.saved();
  turnOff(anders);
  ben.links.accept({ secret: link.secret, owner: link.owner, name: link.name });
  ben.blocked.add(anders.identity);
  anders = phoneOf("Anders", { identity: key(0xa), saved });
  await timePasses();
  expect(anders.heard).toEqual([]);
  expect(ben.links.accepted()).toMatchObject([{ name: "Anders", state: "blocked" }]);
  ben.links.forget({ secret: link.secret });
  expect(ben.links.accepted()).toEqual([]);
});

it("shows no waiting accept of a friend's link, also when the friend blocked this person", async () => {
  const link = linkOf(anders);
  acceptLinkOf(anders, { by: ben });
  await timePasses();
  ben.links.forget({ secret: link.secret });
  anders.blocked.add(ben.identity);
  anders.links.peopleChanged();
  ben.links.accept(link);
  await timePasses();
  expect(ben.links.accepted()).toEqual([]);
  anders.blocked.clear();
  anders.links.peopleChanged();
  await timePasses();
  expect(ben.links.accepted()).toEqual([]);
});

it("brings back a friend who removed this person and sent a new link", async () => {
  acceptLinkOf(anders, { by: ben });
  await timePasses();
  ben.links.forget({ secret: linkOf(anders).secret });
  anders.friends.delete(ben.identity);
  anders.links.friendGone({ identity: ben.identity });
  anders.links.renew();
  acceptLinkOf(anders, { by: ben });
  await timePasses();
  expect([...anders.friends.keys()]).toEqual([ben.identity]);
  expect(stateAt(ben)).toBe("friends");
});

it("shows nothing when friends open each other's link again", async () => {
  acceptLinkOf(anders, { by: ben });
  await timePasses();
  ben.links.forget({ secret: linkOf(anders).secret });
  acceptLinkOf(anders, { by: ben });
  expect(ben.links.accepted()).toEqual([]);
  await timePasses();
  expect([ben.links.accepted(), ben.saved().accepted]).toEqual([[], []]);
});

it("keeps a friend who was added again before the removal was done", async () => {
  acceptLinkOf(anders, { by: ben });
  await timePasses();
  anders.links.friendGone({ identity: ben.identity });
  anders.links.renew();
  expect(meetsOf(ben)).toEqual([anders]);
});

it("answers no link of a phone that was replaced, and makes none, until that is undone", async () => {
  const { secret } = linkOf(anders);
  anders.isResting = true;
  anders.links.peopleChanged();
  expect([anders.links.link(), anders.links.renew()]).toEqual([undefined, undefined]);
  expect(anders.saved().link?.secret).toBe(secret);
  const owner = sha256(`justus-friend-owner/v1:${secret}:${anders.identity}`);
  ben.links.accept({ secret, owner, name: "Anders" });
  await timePasses(60_000);
  expect([...anders.topics]).toEqual([]);

  // They still meet through an album: it says nothing there either.
  const album = key(0xa1);
  for (const { topics } of [anders, ben]) topics.add(album);
  await timePasses();
  expect(anders.heard).not.toEqual([]);
  expect([ben.heard, anders.friends.size, stateAt(ben)]).toEqual([[], 0, "waiting"]);
  for (const { topics } of [anders, ben]) topics.delete(album);

  anders.isResting = false;
  anders.links.peopleChanged();
  await timePasses();
  expect(stateAt(ben)).toBe("friends");
});

it("sends no accept from a phone that was replaced, until that is undone", async () => {
  const link = linkOf(anders);
  ben.isResting = true;
  ben.links.accept(link);
  const album = key(0xa1);
  for (const { topics } of [anders, ben]) topics.add(album);
  await timePasses(60_000);
  expect(anders.heard).toEqual([]);
  ben.isResting = false;
  ben.links.peopleChanged();
  await timePasses();
  expect(stateAt(ben)).toBe("friends");
});

it("meets no friend while it is a computer of somebody, and does again once it is not", async () => {
  acceptLinkOf(anders, { by: ben });
  await timePasses();
  expect(stateAt(ben)).toBe("friends");
  const before = [...ben.topics];
  expect(before).not.toEqual([]);
  ben.isResting = true;
  ben.isComputer = true;
  ben.links.peopleChanged();
  expect(ben.links.isComputer()).toBe(true);
  expect([...ben.topics]).toEqual([]);
  ben.isResting = false;
  ben.isComputer = false;
  ben.links.peopleChanged();
  expect([...ben.topics].toSorted()).toEqual(before.toSorted());
});

const DAY_MS = 24 * 60 * 60 * 1000;

/** The topic everybody with the link meets on. */
function topicOf(link: Pick<FriendLinkShown, "secret">): string {
  return sha256(`justus-friend/v1:${link.secret}`);
}

it("leaves the topic of a link seven days after it was turned off, also while the app stays open", async () => {
  const old = linkOf(anders);
  anders.links.renew();
  await timePasses(6 * DAY_MS);
  expect(anders.topics.has(topicOf(old))).toBe(true);
  await timePasses(DAY_MS);
  expect(anders.topics.has(topicOf(old))).toBe(false);
  expect(anders.topics.has(topicOf(linkOf(anders)))).toBe(true);
});

it("is not on the topic of a link that ended while the phone was off", async () => {
  const old = linkOf(anders);
  anders.links.renew();
  const saved = anders.saved();
  turnOff(anders);
  await timePasses(30 * DAY_MS);
  anders = phoneOf("Anders", { identity: key(0xa), saved });
  expect([...anders.topics]).toEqual([topicOf(linkOf(anders))]);
  // Who meets this phone in an album still hears that the link is off.
  anders.topics.add("an album");
  ben.topics.add("an album");
  ben.links.accept({ secret: old.secret, owner: old.owner, name: old.name });
  await timePasses();
  expect(stateAt(ben)).toBe("linkOff");
});

it("reads a link turned off without a time, or with one still to come, as turned off now", () => {
  const now = 100 * DAY_MS;
  const off = [key(1), { secret: key(2), at: now + DAY_MS }, { secret: key(3), at: 5 }];
  const saved = { version: 1, off, accepted: [], newcomers: [], meetings: {} };
  expect(friendLinksFromJson(saved, { now })?.off).toEqual([
    { secret: key(1), at: now },
    { secret: key(2), at: now },
    { secret: key(3), at: 5 },
  ]);
  expect(friendLinksFromJson({ ...saved, off: [{ secret: key(1) }] }, { now })).toBeUndefined();
});

it.each(["still a friend", "removed before"])(
  "makes a new link when somebody who came by it is blocked, %s, and leaves the old topic at once",
  async (how) => {
    const old = linkOf(anders);
    acceptLinkOf(anders, { by: ben });
    await timePasses();
    if (how === "removed before") {
      anders.friends.clear();
      anders.links.friendGone({ identity: ben.identity });
    }
    anders.links.peopleChanged();
    expect(linkOf(anders).secret).toBe(old.secret);
    expect(anders.links.heldBy()).toEqual([ben.identity]);
    anders.blocked.add(ben.identity);
    anders.links.peopleChanged();
    expect(linkOf(anders).secret).not.toBe(old.secret);
    expect(anders.links.heldBy()).toEqual([]);
    expect([...anders.topics]).toEqual([topicOf(linkOf(anders))]);
    expect(anders.saved().off).toEqual([]);
  },
);

it("names who came by the link by each of their phones", async () => {
  acceptLinkOf(anders, { by: ben });
  await timePasses();
  anders.otherPhones.set(ben.identity, [key(0xb2)]);
  expect(anders.links.heldBy()).toEqual([ben.identity, key(0xb2)]);
});

it("has no holders and makes no link when nobody asked for one", () => {
  expect(anders.links.heldBy()).toEqual([]);
  expect(anders.saved().link).toBeUndefined();
});

it("names nobody while the links rest: a block does not end the link then", async () => {
  acceptLinkOf(anders, { by: ben });
  await timePasses();
  anders.isResting = true;
  expect(anders.links.heldBy()).toEqual([]);
});

it("keeps the link when somebody is blocked who did not come by it", () => {
  const { secret } = linkOf(anders);
  anders.blocked.add(ben.identity);
  anders.links.peopleChanged();
  expect(linkOf(anders).secret).toBe(secret);
});

it("keeps an accept of a link that works for weeks, until both phones are on", async () => {
  const link = linkOf(anders);
  const saved = anders.saved();
  turnOff(anders);
  ben.links.accept({ secret: link.secret, owner: link.owner, name: link.name });
  // Only the clock: the accept looks for its maker every ten seconds, and nothing else happens in between.
  vi.setSystemTime(Date.now() + 40 * DAY_MS);
  anders = phoneOf("Anders", { identity: key(0xa), saved });
  await timePasses();
  expect(stateAt(ben)).toBe("friends");
});
