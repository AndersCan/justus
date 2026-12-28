import { recordRuns } from "@mantaq/inspect/record";
import { expect, test } from "vite-plus/test";
import {
  acceptFriend,
  answerFriendLinkMachine,
  declineFriend,
  followFriendLink,
  friendHeard,
  linkWasTurnedOff,
  takeBackAccept,
} from "./answer-friend-link-machine";
import { watchWalk } from "../walk-end";

const make = recordRuns(answerFriendLinkMachine);
const fromAnders = { link: "friend-link-maple", name: "Anders" };
const name = "Anders";

test("Ben accepts Anders's friend link, and Anders adds Ben to Summer house", () => {
  const actor = make.create({});
  const end = watchWalk(actor);
  actor.send(followFriendLink.create(fromAnders));
  actor.send(acceptFriend.create());
  actor.send(friendHeard.create({ name }));
  expect(end()).toEqual({ state: "becameFriends", payload: { name }, told: ["sendAccept"] });
});

test("Ben declines Anders's friend link, and Anders isn't told", () => {
  const actor = make.create({});
  const end = watchWalk(actor);
  actor.send(followFriendLink.create(fromAnders));
  actor.send(declineFriend.create());
  expect(end()).toEqual({ state: "declinedFriend", payload: { name }, told: [] });
});

test("Ben accepts while Anders's phone is off, and they're friends once both are on", () => {
  const actor = make.create({});
  const end = watchWalk(actor);
  actor.send(followFriendLink.create(fromAnders));
  actor.send(acceptFriend.create());
  expect(end()).toEqual({
    state: "waitingToTellFriend",
    payload: fromAnders,
    told: ["sendAccept"],
  });
  actor.send(friendHeard.create({ name }));
  expect(actor.state.name).toBe("becameFriends");
});

test("Anders makes a new friend link, and the old one stops working for Ben", () => {
  const actor = make.create({});
  const end = watchWalk(actor);
  actor.send(followFriendLink.create(fromAnders));
  actor.send(acceptFriend.create());
  actor.send(linkWasTurnedOff.create());
  expect(end()).toEqual({ state: "friendLinkTurnedOff", payload: { name }, told: ["sendAccept"] });
});

test("Ben takes the accept back before Anders's phone heard it", () => {
  const actor = make.create({});
  const end = watchWalk(actor);
  actor.send(followFriendLink.create(fromAnders));
  actor.send(acceptFriend.create());
  actor.send(takeBackAccept.create());
  expect(end()).toEqual({
    state: "noFriendLinkOpen",
    payload: undefined,
    told: ["sendAccept", "stopAccept"],
  });
});

test("Ben takes the accept back too late, and they're friends on both phones", () => {
  const actor = make.create({});
  const end = watchWalk(actor);
  actor.send(followFriendLink.create(fromAnders));
  actor.send(acceptFriend.create());
  actor.send(takeBackAccept.create());
  actor.send(friendHeard.create({ name }));
  expect(end()).toEqual({
    state: "becameFriends",
    payload: { name },
    told: ["sendAccept", "stopAccept"],
  });
});
