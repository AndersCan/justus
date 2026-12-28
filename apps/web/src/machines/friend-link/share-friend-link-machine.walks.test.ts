import type { FriendLink } from "@justus/core";
import { recordRuns } from "@mantaq/inspect/record";
import { expect, test } from "vite-plus/test";
import {
  closeFriendSheet,
  newcomersRead,
  openFriendLink,
  removeNewFriend,
  renewFriendLink,
  type ShareFriendLinkPort,
  shareFriendLinkMachine,
} from "./share-friend-link-machine";
import { watchWalk } from "../walk-end";

const make = recordRuns(shareFriendLinkMachine);
const link: FriendLink = { secret: "5e".repeat(32), owner: "0a".repeat(32), name: "Anders" };
const newLink: FriendLink = { ...link, secret: "5f".repeat(32) };
const ben = { identity: "62".repeat(32), name: "Ben" };
const kim = { identity: "6b".repeat(32), name: "Kim" };
const words = { theirs: "prevent goat health base hobby fence", yours: "a b c d e f" };

const port: ShareFriendLinkPort = {
  link: () => Promise.resolve([null, { link }]),
  renewLink: () => Promise.resolve([null, { link: newLink }]),
  words: () => Promise.resolve([null, { words }]),
};

/** Anders taps "Add a friend", and the link shows. */
async function opened() {
  const actor = make.create({ port });
  const end = watchWalk(actor);
  actor.send(openFriendLink.create());
  await actor.settled();
  expect(end()).toEqual({ state: "showingFriendLink", payload: { link }, told: [] });
  return { actor, end };
}

test("Ben accepts Anders's friend link, and Anders adds Ben to Summer house", async () => {
  const { actor, end } = await opened();
  actor.send(newcomersRead.create({ friends: [ben] }));
  await actor.settled();
  expect(end()).toEqual({ state: "friendAdded", payload: ben, told: [] });
  expect(actor.snapshot().context.words).toBe(words.theirs);
});

test("Ben declines Anders's friend link, and Anders isn't told", async () => {
  const { actor, end } = await opened();
  actor.send(closeFriendSheet.create());
  expect(end()).toEqual({ state: "showingFriends", payload: undefined, told: [] });
});

test("Ben accepts while Anders's phone is off, and they're friends once both are on", async () => {
  const { actor, end } = await opened();
  actor.send(closeFriendSheet.create());
  actor.send(newcomersRead.create({ friends: [ben] }));
  await actor.settled();
  expect(end()).toEqual({ state: "friendAdded", payload: ben, told: [] });
});

test("Anders makes a new friend link, and the old one stops working for Ben", async () => {
  const { actor, end } = await opened();
  actor.send(renewFriendLink.create());
  await actor.settled();
  expect(end()).toEqual({ state: "showingFriendLink", payload: { link: newLink }, told: [] });
});

test("Somebody Anders doesn't know accepts a forwarded link, and Anders removes them", async () => {
  const { actor, end } = await opened();
  actor.send(newcomersRead.create({ friends: [kim] }));
  await actor.settled();
  actor.send(removeNewFriend.create({ identity: kim.identity }));
  expect(end()).toEqual({ state: "showingFriends", payload: undefined, told: ["dropFriend"] });
});

test("Ben and Kim accept while Anders's app is closed, and Anders sees both", async () => {
  const actor = make.create({ port });
  const end = watchWalk(actor);
  actor.send(newcomersRead.create({ friends: [ben, kim] }));
  await actor.settled();
  actor.send(closeFriendSheet.create());
  await actor.settled();
  expect(end()).toEqual({ state: "friendAdded", payload: kim, told: ["newcomerSeen"] });
  actor.send(closeFriendSheet.create());
  expect(end()).toEqual({
    state: "showingFriends",
    payload: undefined,
    told: ["newcomerSeen", "newcomerSeen"],
  });
});

test("Kim accepts while Anders checks Ben's ID, and Ben stays on screen", async () => {
  const { actor, end } = await opened();
  actor.send(newcomersRead.create({ friends: [ben] }));
  await actor.settled();
  actor.send(newcomersRead.create({ friends: [ben, kim] }));
  expect(end().payload).toEqual(ben);
  expect(actor.snapshot().context.words).toBe(words.theirs);
  actor.send(closeFriendSheet.create());
  await actor.settled();
  expect(end().payload).toEqual(kim);
});

test("Anders's friend link can't be read, and Try again reads it", async () => {
  let isBroken = true;
  const actor = make.create({
    port: {
      ...port,
      link: () => (isBroken ? Promise.reject(new Error("no answer")) : port.link()),
    },
  });
  const end = watchWalk(actor);
  actor.send(openFriendLink.create());
  await actor.settled();
  expect(end().state).toBe("friendLinkFailed");
  isBroken = false;
  actor.send(openFriendLink.create());
  await actor.settled();
  expect(end()).toEqual({ state: "showingFriendLink", payload: { link }, told: [] });
});

test("Ben accepts while Anders is asked about a new link, and the new link is made", async () => {
  const { actor, end } = await opened();
  actor.send(newcomersRead.create({ friends: [ben] }));
  actor.send(renewFriendLink.create());
  await actor.settled();
  expect(end()).toEqual({ state: "showingFriendLink", payload: { link: newLink }, told: [] });
  actor.send(newcomersRead.create({ friends: [ben] }));
  expect(end().payload).toEqual(ben);
});

test("Kim takes the friendship back while Anders is asked about removing Kim, and Ben stays", async () => {
  const actor = make.create({ port });
  const end = watchWalk(actor);
  actor.send(newcomersRead.create({ friends: [kim, ben] }));
  actor.send(newcomersRead.create({ friends: [ben] }));
  actor.send(removeNewFriend.create({ identity: kim.identity }));
  await actor.settled();
  expect(end()).toEqual({ state: "friendAdded", payload: ben, told: [] });
});
