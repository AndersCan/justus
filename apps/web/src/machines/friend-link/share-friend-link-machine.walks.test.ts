import { recordRuns } from "@mantaq/inspect/record";
import { expect, test } from "vite-plus/test";
import {
  closeFriendSheet,
  friendWasRemoved,
  linkAccepted,
  openFriendLink,
  removeNewFriend,
  renewFriendLink,
  shareFriendLinkMachine,
} from "./share-friend-link-machine";
import { watchWalk } from "../walk-end";

const make = recordRuns(shareFriendLinkMachine);
const link = "friend-link-maple";
const ben = { identity: "ben", name: "Ben" };

test("Ben accepts Anders's friend link, and Anders adds Ben to Summer house", () => {
  const actor = make.create({});
  const end = watchWalk(actor);
  actor.send(openFriendLink.create({ link }));
  actor.send(linkAccepted.create({ link, ...ben }));
  expect(end()).toEqual({ state: "friendAdded", payload: ben, told: ["confirmFriend"] });
});

test("Ben declines Anders's friend link, and Anders isn't told", () => {
  const actor = make.create({});
  const end = watchWalk(actor);
  actor.send(openFriendLink.create({ link }));
  actor.send(closeFriendSheet.create());
  expect(end()).toEqual({ state: "showingFriends", payload: undefined, told: [] });
});

test("Ben accepts while Anders's phone is off, and they're friends once both are on", () => {
  const actor = make.create({});
  const end = watchWalk(actor);
  actor.send(openFriendLink.create({ link }));
  actor.send(closeFriendSheet.create());
  actor.send(linkAccepted.create({ link, ...ben }));
  expect(end()).toEqual({ state: "friendAdded", payload: ben, told: ["confirmFriend"] });
});

test("Anders makes a new friend link, and the old one stops working for Ben", () => {
  const actor = make.create({});
  const end = watchWalk(actor);
  const newLink = "friend-link-cedar";
  actor.send(openFriendLink.create({ link }));
  actor.send(renewFriendLink.create({ link: newLink }));
  actor.send(linkAccepted.create({ link, ...ben }));
  expect(end()).toEqual({
    state: "showingFriendLink",
    payload: { link: newLink },
    told: ["turnOffFriendLink", "sayLinkTurnedOff"],
  });
});

test("Somebody Anders doesn't know accepts a forwarded link, and Anders removes them", () => {
  const actor = make.create({});
  const end = watchWalk(actor);
  actor.send(openFriendLink.create({ link }));
  actor.send(linkAccepted.create({ link, identity: "kim", name: "Kim" }));
  actor.send(removeNewFriend.create());
  actor.send(linkAccepted.create({ link, identity: "kim", name: "Kim" }));
  expect(end()).toEqual({
    state: "showingFriends",
    payload: undefined,
    told: ["confirmFriend", "dropFriend", "sayLinkTurnedOff"],
  });
});

test("Ben's phone missed the answer, and asks again after Anders made a new link", () => {
  const actor = make.create({});
  const end = watchWalk(actor);
  actor.send(openFriendLink.create({ link }));
  actor.send(linkAccepted.create({ link, ...ben }));
  actor.send(closeFriendSheet.create());
  actor.send(openFriendLink.create({ link }));
  actor.send(renewFriendLink.create({ link: "friend-link-cedar" }));
  actor.send(linkAccepted.create({ link, ...ben }));
  expect(end().told).toEqual(["confirmFriend", "turnOffFriendLink", "confirmFriend"]);
});

test("Anders removes Ben from his friends, and Ben can't come back through the old link", () => {
  const actor = make.create({});
  const end = watchWalk(actor);
  actor.send(openFriendLink.create({ link }));
  actor.send(linkAccepted.create({ link, ...ben }));
  actor.send(closeFriendSheet.create());
  actor.send(friendWasRemoved.create({ identity: ben.identity }));
  actor.send(linkAccepted.create({ link, ...ben }));
  expect(end()).toEqual({
    state: "showingFriends",
    payload: undefined,
    told: ["confirmFriend", "sayLinkTurnedOff"],
  });
});

test("Anders removes Ben by mistake, and Ben comes back through a new link", () => {
  const actor = make.create({});
  const end = watchWalk(actor);
  const newLink = "friend-link-cedar";
  actor.send(openFriendLink.create({ link }));
  actor.send(linkAccepted.create({ link, ...ben }));
  actor.send(closeFriendSheet.create());
  actor.send(friendWasRemoved.create({ identity: ben.identity }));
  actor.send(openFriendLink.create({ link: newLink }));
  actor.send(linkAccepted.create({ link: newLink, ...ben }));
  expect(end()).toEqual({
    state: "friendAdded",
    payload: ben,
    told: ["confirmFriend", "confirmFriend"],
  });
});
