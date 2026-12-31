import type { Peer, PeerLink, PeerTraffic } from "@justus/core";
import { expect, test } from "vite-plus/test";
import {
  COMPUTERS_ID,
  connectedIn,
  groupComputers,
  shownPeer,
  withGroupSpeed,
} from "./own-computers";
import type { PeerSpeed } from "./peer-speeds";

const ben: Peer = { id: "ben", name: "Ben", albums: ["Trip"], link: { state: "looking" } };

interface OwnOptions {
  link?: PeerLink;
  traffic?: PeerTraffic;
}

function ownAt(id: string, options: OwnOptions = {}): Peer {
  const { link = { state: "connected" }, traffic } = options;
  const peer: Peer = { id, name: "", albums: [], isOwnComputer: true, link };
  if (traffic !== undefined) peer.traffic = traffic;
  return peer;
}

test("fewer than two own computers leave the peers as they are", () => {
  const mine = ownAt("mine");
  expect(groupComputers([ben, mine])).toEqual([ben, mine]);
});

test("two own computers become one group in the place of the first, the others keep their order", () => {
  const peers = [ben, ownAt("mine"), { ...ben, id: "cara" }, ownAt("laptop")];
  expect(groupComputers(peers).map((peer) => peer.id)).toEqual(["ben", COMPUTERS_ID, "cara"]);
});

test("the group has no name or albums, is one of ours, and holds all its computers in report order", () => {
  const mine = ownAt("mine");
  const laptop = ownAt("laptop", { link: { state: "stuck", trouble: "noAnswer" } });
  const [group] = groupComputers([mine, laptop]);
  expect(group).toEqual({
    id: COMPUTERS_ID,
    name: "",
    albums: [],
    isOwnComputer: true,
    link: { state: "connected" },
    traffic: { received: 0, sent: 0 },
    computers: [mine, laptop],
  });
});

test.each<[string, PeerLink, PeerLink]>([
  ["connected beats trying", { state: "trying" }, { state: "connected" }],
  [
    "trying without trouble beats trying with one",
    { state: "trying", trouble: "blocked" },
    { state: "trying" },
  ],
  [
    "trying with one beats stuck",
    { state: "stuck", trouble: "blocked" },
    { state: "trying", trouble: "noAnswer" },
  ],
  [
    "stuck with blocked beats looking",
    { state: "looking" },
    { state: "stuck", trouble: "blocked" },
  ],
  [
    "looking beats stuck with noAnswer",
    { state: "stuck", trouble: "noAnswer" },
    { state: "looking" },
  ],
  [
    "stuck with noAnswer beats stuck with notFound",
    { state: "stuck", trouble: "notFound" },
    { state: "stuck", trouble: "noAnswer" },
  ],
])("the group's link is the further of two computers' links: %s", (_name, worse, better) => {
  const [first] = groupComputers([ownAt("a", { link: worse }), ownAt("b", { link: better })]);
  const [second] = groupComputers([ownAt("b", { link: better }), ownAt("a", { link: worse })]);
  expect([first?.link, second?.link]).toEqual([better, better]);
});

test("of two computers that are equally far, the group takes the link of the first", () => {
  const blocked: PeerLink = { state: "stuck", trouble: "blocked" };
  const mustWait: PeerLink = { state: "stuck", trouble: "mustWait" };
  const [first] = groupComputers([ownAt("a", { link: blocked }), ownAt("b", { link: mustWait })]);
  const [second] = groupComputers([ownAt("b", { link: mustWait }), ownAt("a", { link: blocked })]);
  expect([first?.link, second?.link]).toEqual([blocked, mustWait]);
});

test("the group's traffic is the sum over its connected computers, and unset when none is connected", () => {
  const connected = groupComputers([
    ownAt("a", { traffic: { received: 100, sent: 50 } }),
    ownAt("b", { traffic: { received: 10, sent: 5 } }),
    ownAt("c"),
  ])[0];
  const none = groupComputers([
    ownAt("a", { link: { state: "looking" }, traffic: { received: 1, sent: 1 } }),
    ownAt("b", { link: { state: "looking" } }),
  ])[0];
  expect([connected?.traffic, none?.traffic]).toEqual([{ received: 110, sent: 55 }, undefined]);
});

test("the id of a computer, grouped or not, finds that computer as it is", () => {
  const mine = ownAt("mine");
  const peers = [ben, mine, ownAt("laptop")];
  expect([shownPeer(peers, { id: "mine" }), shownPeer([ben, mine], { id: "mine" })]).toEqual([
    mine,
    mine,
  ]);
});

test("the group's id finds the group, and nothing with fewer than two own computers", () => {
  const group = shownPeer([ben, ownAt("mine"), ownAt("laptop")], { id: COMPUTERS_ID });
  expect([
    group?.id,
    group?.computers?.length,
    shownPeer([ben, ownAt("mine")], { id: COMPUTERS_ID }),
  ]).toEqual([COMPUTERS_ID, 2, undefined]);
});

test("any other id finds nothing", () => {
  expect(shownPeer([ben, ownAt("mine"), ownAt("laptop")], { id: "cara" })).toBeUndefined();
});

test("no group leaves the speeds as they are", () => {
  const speeds = new Map<string, PeerSpeed>([["ben", { received: 3, sent: 4 }]]);
  expect(withGroupSpeed(speeds, [ben])).toEqual(speeds);
});

test("the group's speed is the sum of its computers' speeds, a computer without one adding 0", () => {
  const speeds = new Map<string, PeerSpeed>([
    ["a", { received: 100, sent: 50 }],
    ["b", { received: 10, sent: 5 }],
  ]);
  const peers = groupComputers([ownAt("a"), ownAt("b"), ownAt("c")]);
  expect(withGroupSpeed(speeds, peers).get(COMPUTERS_ID)).toEqual({ received: 110, sent: 55 });
});

test("the group has no speed when none of its computers has one", () => {
  const speeds = new Map<string, PeerSpeed>([["ben", { received: 3, sent: 4 }]]);
  const peers = groupComputers([ownAt("a"), ownAt("b")]);
  expect(withGroupSpeed(speeds, peers).has(COMPUTERS_ID)).toBe(false);
});

test("connectedIn counts the group's connected computers, and is 0 for a peer that is no group", () => {
  const peers = groupComputers([
    ownAt("a"),
    ownAt("b", { link: { state: "looking" } }),
    ownAt("c"),
  ]);
  expect([connectedIn(peers[0] ?? ben), connectedIn(ben)]).toEqual([2, 0]);
});
