import { recordRuns } from "@mantaq/inspect/record";
import { expect, test } from "vite-plus/test";
import {
  closeFriendSheet,
  linkAccepted,
  openFriendLink,
  renewFriendLink,
  shareFriendLinkMachine,
  takeOffNewFriend,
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
  expect(end()).toEqual({ state: "friendAdded", payload: ben, told: [] });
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
  expect(end()).toEqual({ state: "friendAdded", payload: ben, told: [] });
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

test("Somebody Anders doesn't know accepts a forwarded link, and Anders takes them off", () => {
  const actor = make.create({});
  const end = watchWalk(actor);
  actor.send(openFriendLink.create({ link }));
  actor.send(linkAccepted.create({ link, identity: "kim", name: "Kim" }));
  actor.send(takeOffNewFriend.create());
  expect(end()).toEqual({ state: "showingFriends", payload: undefined, told: ["dropFriend"] });
});
