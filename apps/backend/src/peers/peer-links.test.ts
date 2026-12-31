import type { PeersReport } from "@justus/core";
import { VirtualClock } from "@mantaq/core";
import { expect, it } from "vite-plus/test";
import type { ConnTraffic, PeerWatch, TrailStep } from "../ports/peer-watch";
import type { Contact } from "./contacts";
import { TRY_LIMIT_MS } from "./peer-link-machine";
import {
  ANSWER_FRESH_MS,
  CONTACTS_KEPT_MS,
  createPeerLinks,
  LOOK_AGAIN_MS,
  LOOKS_AT_ONCE,
  LOOKS_WINDOW_MS,
  MOST_ANSWERS,
  MOST_KNOWN,
  MOST_LOOKS,
  MOST_PEERS,
  MOST_STEPS,
  type PeerLinks,
} from "./peer-links";

interface FakeWatch extends PeerWatch {
  emit(step: TrailStep): void;
  setTraffic(traffic: ConnTraffic[]): void;
  setNodes(nodes: string[]): void;
  setOnline(online: boolean): void;
}

/** A watch that the test drives: it emits steps and sets what it reports. */
function fakeWatch(): FakeWatch {
  let listener: ((step: TrailStep) => void) | undefined;
  let traffic: ConnTraffic[] = [];
  let nodes: string[] = [];
  let online = true;
  return {
    onTrail(next) {
      listener = next;
    },
    traffic: () => traffic.slice(),
    lookOnce: () => {},
    knownNodes: () => nodes.slice(),
    isOnline: () => online,
    emit(step) {
      listener?.(step);
    },
    setTraffic(next) {
      traffic = next;
    },
    setNodes(next) {
      nodes = next;
    },
    setOnline(next) {
      online = next;
    },
  };
}

interface WorldState {
  nowMs: number;
  contacts: Contact[];
  reads: number;
  readsFail: boolean;
  readsHang: boolean;
  lookedFor: string[];
}

interface World {
  links: PeerLinks;
  watch: FakeWatch;
  state: WorldState;
  advance(ms: number): void;
}

/** A phone with a fake now, a virtual clock, and the fake watch. */
function makeWorld(): World {
  const clock = VirtualClock();
  const watch = fakeWatch();
  const state: WorldState = {
    nowMs: 0,
    contacts: [],
    reads: 0,
    readsFail: false,
    readsHang: false,
    lookedFor: [],
  };
  const links = createPeerLinks({
    watch,
    clock,
    now: () => state.nowMs,
    contacts: () => readContacts(state),
    lookFor: (topic) => {
      state.lookedFor.push(topic);
    },
  });
  return {
    links,
    watch,
    state,
    advance(ms) {
      state.nowMs += ms;
      clock.advance(ms);
    },
  };
}

/** Counts a read, and fails it when the world says so. */
function readContacts(state: WorldState): Promise<Contact[]> {
  state.reads += 1;
  if (state.readsHang) return new Promise(() => {});
  return state.readsFail
    ? Promise.reject(new Error("album unreadable"))
    : Promise.resolve(state.contacts);
}

/** A contact in album "Trip", named Maya unless told otherwise. */
function contactOf(overrides: Partial<Contact>): Contact {
  return { id: "maya", topic: "topic-maya", name: "Maya", album: "Trip", ...overrides };
}

interface PeerNamedOptions {
  report: PeersReport;
}

/** The peer with that name, from a report. */
function peerNamed(name: string, options: PeerNamedOptions) {
  return options.report.peers.find((peer) => peer.name === name);
}

it("notes each node once, newest first", async () => {
  const world = makeWorld();
  world.watch.emit({ type: "answered", node: "n1" });
  world.advance(100);
  world.watch.emit({ type: "answered", node: "n2" });
  world.advance(100);
  world.watch.emit({ type: "answered", node: "n1" });
  expect((await world.links.report()).answered).toEqual([
    { node: "n1", at: 200 },
    { node: "n2", at: 100 },
  ]);
});

it("leaves out answers older than ANSWER_FRESH_MS, and keeps only MOST_ANSWERS", async () => {
  const world = makeWorld();
  for (let index = 0; index <= MOST_ANSWERS; index += 1) {
    world.watch.emit({ type: "answered", node: `n${index}` });
  }
  const report = await world.links.report();
  expect({ count: report.answered.length, first: report.answered[0]?.node }).toEqual({
    count: MOST_ANSWERS,
    first: `n${MOST_ANSWERS}`,
  });
  world.advance(ANSWER_FRESH_MS + 1);
  expect((await world.links.report()).answered).toEqual([]);
});

it("tells the phone's owner of a found step, and nobody else", async () => {
  const world = makeWorld();
  world.state.contacts = [
    contactOf({ peerKey: "phone-maya" }),
    contactOf({ id: "ben", name: "Ben", topic: "topic-ben" }),
  ];
  await world.links.report();
  world.watch.emit({ type: "found", topic: "topic-maya", peerKey: "phone-maya" });
  const report = await world.links.report();
  expect({
    maya: peerNamed("Maya", { report })?.link,
    ben: peerNamed("Ben", { report })?.link,
  }).toEqual({ maya: { state: "trying" }, ben: { state: "looking" } });
});

it("gives a kept step to a person who appears later, and drops steps beyond MOST_STEPS", async () => {
  const world = makeWorld();
  world.watch.emit({ type: "found", topic: "topic-maya", peerKey: "phone-maya" });
  world.state.contacts = [contactOf({ peerKey: "phone-maya" })];
  const earlyLink = peerNamed("Maya", { report: await world.links.report() })?.link;

  const late = makeWorld();
  late.watch.emit({ type: "found", topic: "topic-maya", peerKey: "phone-maya" });
  for (let index = 0; index < MOST_STEPS; index += 1) {
    late.watch.emit({ type: "dialing", peerKey: `other-${index}` });
  }
  late.state.contacts = [contactOf({ peerKey: "phone-maya" })];
  const lateLink = peerNamed("Maya", { report: await late.links.report() })?.link;
  expect({ early: earlyLink, late: lateLink }).toEqual({
    early: { state: "trying" },
    late: { state: "looking" },
  });
});

it("says notFound to people on a topic that was searched and found nobody", async () => {
  const world = makeWorld();
  world.state.contacts = [contactOf({}), contactOf({ id: "ben", name: "Ben", topic: "topic-ben" })];
  await world.links.report();
  world.watch.emit({ type: "lookedUp", topic: "topic-maya", phones: [] });
  world.watch.emit({ type: "lookedUp", topic: "topic-ben", phones: ["phone-ben"] });
  const report = await world.links.report();
  expect({
    maya: peerNamed("Maya", { report })?.link,
    ben: peerNamed("Ben", { report })?.link,
  }).toEqual({
    maya: { state: "stuck", trouble: "notFound" },
    ben: { state: "looking" },
  });
});

it("starts a try for dialing, and gives the trouble of a failed dial", async () => {
  const world = makeWorld();
  world.state.contacts = [contactOf({ peerKey: "phone-maya" })];
  await world.links.report();
  world.watch.emit({ type: "dialing", peerKey: "phone-maya" });
  const tryingLink = peerNamed("Maya", { report: await world.links.report() })?.link;
  world.watch.emit({ type: "dialFailed", peerKey: "phone-maya", why: "no-direct-link" });
  const failedLink = peerNamed("Maya", { report: await world.links.report() })?.link;
  expect({ trying: tryingLink, failed: failedLink }).toEqual({
    trying: { state: "trying" },
    failed: { state: "stuck", trouble: "blocked" },
  });
});

it("marks connected while a connection is theirs, and sums only their traffic", async () => {
  const world = makeWorld();
  world.state.contacts = [contactOf({ identity: "maya-id", peerKey: "phone-maya" })];
  await world.links.report();
  world.watch.setTraffic([
    { peerKey: "phone-maya", identity: "maya-id", received: 10, sent: 4 },
    { peerKey: "phone-maya", identity: "maya-id", received: 5, sent: 1 },
    { peerKey: "phone-stranger", identity: "ben-id", received: 99, sent: 99 },
  ]);
  const connected = peerNamed("Maya", { report: await world.links.report() });
  expect(connected).toMatchObject({
    link: { state: "connected" },
    traffic: { received: 15, sent: 5 },
  });
  world.watch.setTraffic([]);
  const closed = peerNamed("Maya", { report: await world.links.report() });
  expect({ link: closed?.link, traffic: closed?.traffic }).toEqual({
    link: { state: "looking" },
    traffic: undefined,
  });
});

it("reads the contacts again only once CONTACTS_KEPT_MS old, and shares one read between reports", async () => {
  const world = makeWorld();
  await Promise.all([world.links.report(), world.links.report()]);
  const readsShared = world.state.reads;
  world.advance(CONTACTS_KEPT_MS - 1);
  await world.links.report();
  const readsBeforeAged = world.state.reads;
  world.advance(1);
  await world.links.report();
  expect({ readsShared, readsBeforeAged, readsAged: world.state.reads }).toEqual({
    readsShared: 1,
    readsBeforeAged: 1,
    readsAged: 2,
  });
});

it("keeps the last read's people when a read fails, and says so when there was none", async () => {
  const world = makeWorld();
  world.state.readsFail = true;
  await expect(world.links.report()).rejects.toThrow("album unreadable");
  world.state.readsFail = false;
  world.state.contacts = [contactOf({})];
  world.advance(CONTACTS_KEPT_MS);
  expect((await world.links.report()).peers).toHaveLength(1);
  world.state.readsFail = true;
  world.advance(CONTACTS_KEPT_MS);
  expect((await world.links.report()).peers).toHaveLength(1);
});

it("lists peers in peopleOf order, at most MOST_PEERS", async () => {
  const world = makeWorld();
  world.state.contacts = Array.from({ length: MOST_PEERS + 1 }, (_unused, index) => {
    const padded = String(index).padStart(3, "0");
    return contactOf({ id: `id-${index}`, name: `Person ${padded}` });
  });
  const peers = (await world.links.report()).peers;
  expect(peers).toHaveLength(MOST_PEERS);
  expect(peers[0]?.name).toBe("Person 000");
});

it("looks for an unconnected person once per LOOK_AGAIN_MS", async () => {
  const world = makeWorld();
  world.state.contacts = [contactOf({})];
  await world.links.report();
  await world.links.report();
  const lookedOnce = [...world.state.lookedFor];
  world.advance(LOOK_AGAIN_MS);
  await world.links.report();
  expect({ once: lookedOnce, again: world.state.lookedFor }).toEqual({
    once: ["topic-maya"],
    again: ["topic-maya", "topic-maya"],
  });
});

it("looks for a few people at a time, those who waited longest first", async () => {
  const world = makeWorld();
  const names = ["a", "b", "c", "d", "e"];
  const topics = names.map((name) => `topic-${name}`);
  world.state.contacts = names.map((name) => contactOf({ id: name, name, topic: `topic-${name}` }));
  await world.links.report();
  const firstLooks = [...world.state.lookedFor];
  await world.links.report();
  expect({ first: firstLooks, all: world.state.lookedFor }).toEqual({
    first: topics.slice(0, LOOKS_AT_ONCE),
    all: topics,
  });
});

it("starts at most MOST_LOOKS a minute, however many people are away", async () => {
  const world = makeWorld();
  world.state.contacts = Array.from({ length: MOST_LOOKS * 2 }, (_unused, index) =>
    contactOf({ id: `id-${index}`, name: `Person ${index}`, topic: `topic-${index}` }),
  );
  await Promise.all(Array.from({ length: MOST_LOOKS }, () => world.links.report()));
  const inOneMinute = world.state.lookedFor.length;
  world.advance(LOOKS_WINDOW_MS);
  await world.links.report();
  expect({ inOneMinute, later: world.state.lookedFor.length }).toEqual({
    inOneMinute: MOST_LOOKS,
    later: MOST_LOOKS + LOOKS_AT_ONCE,
  });
});

/** Al, asked to let this phone into an album: only the invite leads to his phone, and others opened it too. */
const askedAl: Contact = {
  id: "al",
  identity: "al-id",
  topic: "invite",
  isInvite: true,
  name: "Al",
  album: "Trip",
};

it("somebody else on the same invite is not the Admin", async () => {
  const world = makeWorld();
  world.state.contacts = [askedAl];
  async function linkOfAl() {
    return peerNamed("Al", { report: await world.links.report() })?.link;
  }
  await world.links.report();
  world.watch.emit({ type: "found", topic: "invite", peerKey: "phone-1" });
  world.watch.emit({ type: "dialFailed", peerKey: "phone-1", why: "no-answer" });
  const guessed = await linkOfAl();
  world.watch.setTraffic([{ peerKey: "phone-1", received: 0, sent: 0 }]);
  const unproven = await linkOfAl();
  world.watch.setTraffic([{ peerKey: "phone-1", identity: "ben-id", received: 0, sent: 0 }]);
  const provenBen = await linkOfAl();
  world.watch.emit({ type: "lookedUp", topic: "invite", phones: ["phone-1"] });
  const onlyBenThere = await linkOfAl();
  world.watch.setTraffic([{ peerKey: "phone-2", identity: "al-id", received: 0, sent: 0 }]);
  expect({ guessed, unproven, provenBen, onlyBenThere, provenAl: await linkOfAl() }).toEqual({
    guessed: { state: "stuck", trouble: "noAnswer" },
    unproven: { state: "stuck", trouble: "noAnswer" },
    provenBen: { state: "looking" },
    onlyBenThere: { state: "stuck", trouble: "notFound" },
    provenAl: { state: "connected" },
  });
});

it("somebody with a new phone is not found only when neither phone is, and connected by either", async () => {
  const world = makeWorld();
  world.state.contacts = [
    contactOf({ identity: "old-id", topic: "topic-old", album: "A" }),
    contactOf({ identity: "new-id", topic: "topic-new", album: "B" }),
  ];
  async function linkOfMaya() {
    return peerNamed("Maya", { report: await world.links.report() })?.link;
  }
  await world.links.report();
  const { lookedFor } = world.state;
  world.watch.emit({ type: "lookedUp", topic: "topic-old", phones: [] });
  const oldMissing = await linkOfMaya();
  world.watch.emit({ type: "lookedUp", topic: "topic-new", phones: [] });
  const bothMissing = await linkOfMaya();
  world.watch.setTraffic([{ peerKey: "phone-new", identity: "new-id", received: 0, sent: 0 }]);
  expect({ lookedFor, oldMissing, bothMissing, back: await linkOfMaya() }).toEqual({
    lookedFor: ["topic-old", "topic-new"],
    oldMissing: { state: "looking" },
    bothMissing: { state: "stuck", trouble: "notFound" },
    back: { state: "connected" },
  });
});

it("an album that is slow to read does not hold up a later report", async () => {
  const world = makeWorld();
  world.state.contacts = [contactOf({})];
  await world.links.report();
  world.state.readsHang = true;
  world.advance(CONTACTS_KEPT_MS);
  expect((await world.links.report()).peers).toHaveLength(1);
});

it("a try the app itself gave up says nothing of the other phone", async () => {
  const world = makeWorld();
  world.state.contacts = [contactOf({ peerKey: "phone-maya" })];
  await world.links.report();
  world.watch.emit({ type: "dialing", peerKey: "phone-maya" });
  world.watch.emit({ type: "dialDropped", peerKey: "phone-maya" });
  const report = await world.links.report();
  expect(peerNamed("Maya", { report })?.link).toEqual({ state: "looking" });
});

it("forgets a try of long ago, and what went wrong before a phone connected", async () => {
  const world = makeWorld();
  world.watch.emit({ type: "dialing", peerKey: "phone-maya" });
  world.watch.emit({ type: "dialFailed", peerKey: "phone-ben", why: "no-answer" });
  world.watch.setTraffic([{ peerKey: "phone-ben", received: 0, sent: 0 }]);
  await world.links.report();
  world.watch.setTraffic([]);
  world.advance(TRY_LIMIT_MS + CONTACTS_KEPT_MS);
  world.state.contacts = [
    contactOf({ peerKey: "phone-maya" }),
    contactOf({ id: "ben", name: "Ben", topic: "topic-ben", peerKey: "phone-ben" }),
  ];
  const { peers } = await world.links.report();
  expect(peers.map(({ link }) => link)).toEqual([{ state: "looking" }, { state: "looking" }]);
});

it("caps known nodes at MOST_KNOWN and passes isOnline and now on", async () => {
  const world = makeWorld();
  world.watch.setNodes(Array.from({ length: MOST_KNOWN + 1 }, (_unused, index) => `node-${index}`));
  world.watch.setOnline(false);
  world.advance(42);
  const report = await world.links.report();
  expect({ known: report.known.length, isOnline: report.isOnline, now: report.now }).toEqual({
    known: MOST_KNOWN,
    isOnline: false,
    now: 42,
  });
});

it("after close, no peers, no look, and later steps change nothing", async () => {
  const world = makeWorld();
  world.state.contacts = [contactOf({})];
  await world.links.report();
  world.links.close();
  world.watch.emit({ type: "answered", node: "late" });
  world.advance(LOOK_AGAIN_MS);
  const report = await world.links.report();
  expect({
    peers: report.peers,
    answered: report.answered,
    lookedFor: world.state.lookedFor,
  }).toEqual({ peers: [], answered: [], lookedFor: ["topic-maya"] });
});

it("reports an own computer with isOwnComputer, connected with its traffic", async () => {
  const world = makeWorld();
  world.state.contacts = [
    contactOf({
      id: "mac",
      identity: "mac-id",
      topic: "topic-mac",
      name: "Mac",
      album: "",
      isOwnComputer: true,
    }),
    contactOf({ identity: "maya-id", peerKey: "phone-maya" }),
  ];
  await world.links.report();
  world.watch.setTraffic([{ peerKey: "phone-mac", identity: "mac-id", received: 7, sent: 3 }]);
  const report = await world.links.report();
  expect({
    mac: peerNamed("Mac", { report }),
    maya: peerNamed("Maya", { report }),
  }).toEqual({
    mac: expect.objectContaining({
      isOwnComputer: true,
      albums: [],
      link: { state: "connected" },
      traffic: { received: 7, sent: 3 },
    }),
    maya: expect.not.objectContaining({ isOwnComputer: true }),
  });
});

it("says notFound to an own computer that was searched and found nobody, and looks for it like the others", async () => {
  const world = makeWorld();
  world.state.contacts = [
    contactOf({
      id: "mac",
      identity: "mac-id",
      topic: "topic-mac",
      name: "Mac",
      album: "",
      isOwnComputer: true,
    }),
  ];
  await world.links.report();
  world.watch.emit({ type: "lookedUp", topic: "topic-mac", phones: [] });
  const report = await world.links.report();
  expect({
    link: peerNamed("Mac", { report })?.link,
    looked: world.state.lookedFor,
  }).toEqual({
    link: { state: "stuck", trouble: "notFound" },
    looked: ["topic-mac"],
  });
});

it("reports no own-computer flag on somebody else's peer", async () => {
  const world = makeWorld();
  world.state.contacts = [contactOf({ peerKey: "phone-maya" })];
  const report = await world.links.report();
  expect(peerNamed("Maya", { report })).not.toHaveProperty("isOwnComputer");
});
