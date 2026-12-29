import { CoreError } from "@ekrooh/bare/core";
import { type AcceptedFriendLink, FriendError, type FriendLink } from "@justus/core";
import { recordRuns } from "@mantaq/inspect/record";
import { expect, test } from "vite-plus/test";
import {
  acceptFriend,
  acceptsRead,
  type AnswerFriendLinkPort,
  answerFriendLinkMachine,
  closeFriendRequest,
  followFriendLink,
  takeBackAccept,
} from "./answer-friend-link-machine";
import { watchWalk } from "../walk-end";

const make = recordRuns(answerFriendLinkMachine);
const link: FriendLink = { secret: "5e".repeat(32), owner: "0a".repeat(32), name: "Anders" };
const { secret } = link;
const fromKari: FriendLink = { secret: "5f".repeat(32), owner: "0b".repeat(32), name: "Kari" };

/** The backend keeps the accept; the other phone answers later. */
const port: AnswerFriendLinkPort = {
  acceptLink: (opened) => Promise.resolve([null, { accepted: [waiting(opened)] }]),
  words: (identity) => Promise.resolve([null, { words: { theirs: idOf(identity), yours: "" } }]),
};

const anders = "a1".repeat(32);

function idOf(identity: string): string {
  const start = identity.slice(0, 2);
  return `the ID of ${start}`;
}

function waiting(opened: FriendLink): AcceptedFriendLink {
  return { ...opened, state: "waiting" };
}

/** Ben opens Anders's link and taps Accept. */
async function accepted() {
  const actor = make.create({ port });
  const end = watchWalk(actor);
  actor.send(followFriendLink.create({ link }));
  actor.send(acceptFriend.create());
  await actor.settled();
  return { actor, end };
}

test("Ben accepts Anders's friend link, and Anders adds Ben to Summer house", async () => {
  const { actor, end } = await accepted();
  actor.send(acceptsRead.create({ accepted: [{ ...link, state: "friends" }] }));
  expect(end()).toEqual({
    state: "answered",
    payload: { link: { ...link, state: "friends" } },
    told: [],
  });
});

test("Ben declines Anders's friend link, and Anders isn't told", () => {
  const actor = make.create({ port });
  const end = watchWalk(actor);
  actor.send(followFriendLink.create({ link }));
  actor.send(closeFriendRequest.create());
  expect(end()).toEqual({ state: "noFriendLinkOpen", payload: undefined, told: [] });
});

test("Ben accepts while Anders's phone is off, and they're friends once both are on", async () => {
  const { actor, end } = await accepted();
  expect(end()).toEqual({ state: "waitingToTellFriend", payload: { link }, told: [] });
  actor.send(closeFriendRequest.create());
  expect(actor.state.name).toBe("noFriendLinkOpen");
  actor.send(acceptsRead.create({ accepted: [{ ...link, state: "friends" }] }));
  expect(end()).toEqual({
    state: "answered",
    payload: { link: { ...link, state: "friends" } },
    told: [],
  });
});

test("Anders makes a new friend link, and the old one stops working for Ben", async () => {
  const { actor, end } = await accepted();
  actor.send(acceptsRead.create({ accepted: [{ ...link, state: "linkOff" }] }));
  expect(end()).toEqual({
    state: "answered",
    payload: { link: { ...link, state: "linkOff" } },
    told: [],
  });
});

test("Ben takes the accept back before Anders's phone heard it", async () => {
  const { actor, end } = await accepted();
  actor.send(takeBackAccept.create({ secret }));
  expect(end()).toEqual({ state: "noFriendLinkOpen", payload: undefined, told: ["forgetAccept"] });
});

test("Ben opens the link again while the accept waits", async () => {
  const { actor, end } = await accepted();
  actor.send(closeFriendRequest.create());
  actor.send(followFriendLink.create({ link }));
  expect(end()).toEqual({ state: "waitingToTellFriend", payload: { link }, told: [] });
});

test("Anders and Kari answer while Ben's app is closed, and Ben sees both", () => {
  const actor = make.create({ port });
  const end = watchWalk(actor);
  const answers: AcceptedFriendLink[] = [
    { ...link, state: "friends" },
    { ...fromKari, state: "linkOff" },
  ];
  actor.send(acceptsRead.create({ accepted: answers }));
  expect(end().payload).toEqual({ link: { ...link, state: "friends" } });
  actor.send(closeFriendRequest.create());
  expect(end()).toEqual({
    state: "answered",
    payload: { link: { ...fromKari, state: "linkOff" } },
    told: ["forgetAccept"],
  });
  actor.send(closeFriendRequest.create());
  expect(actor.state.name).toBe("noFriendLinkOpen");
});

test("Anders answers while Ben reads Kari's link, and Ben sees it after", () => {
  const actor = make.create({ port });
  const end = watchWalk(actor);
  actor.send(followFriendLink.create({ link: fromKari }));
  actor.send(acceptsRead.create({ accepted: [{ ...link, state: "friends" }] }));
  expect(end().payload).toEqual({ link: fromKari });
  actor.send(closeFriendRequest.create());
  expect(end()).toEqual({
    state: "answered",
    payload: { link: { ...link, state: "friends" } },
    told: [],
  });
});

test("Ben opens the friend link of Ben's own phone, and nothing is sent", async () => {
  const error = new CoreError(FriendError.OWN_LINK, "this phone's own friend link");
  const actor = make.create({
    port: { ...port, acceptLink: () => Promise.resolve([error, null]) },
  });
  const end = watchWalk(actor);
  actor.send(followFriendLink.create({ link }));
  actor.send(acceptFriend.create());
  await actor.settled();
  expect(end()).toEqual({ state: "acceptNotSaved", payload: { link, why: "ownLink" }, told: [] });
});

test("Ben opens the link of somebody Ben blocked, and hears why nothing happens", async () => {
  const { actor, end } = await accepted();
  actor.send(acceptsRead.create({ accepted: [{ ...link, state: "blocked" }] }));
  expect(end()).toEqual({
    state: "answered",
    payload: { link: { ...link, state: "blocked" } },
    told: [],
  });
  actor.send(closeFriendRequest.create());
  expect(end()).toEqual({ state: "noFriendLinkOpen", payload: undefined, told: ["forgetAccept"] });
});

test("Ben opens a new link of somebody Ben blocked, and is told before an Accept", async () => {
  const actor = make.create({
    port: { ...port, isBlockedPersonsLink: () => Promise.resolve(true) },
  });
  const end = watchWalk(actor);
  actor.send(followFriendLink.create({ link }));
  await actor.settled();
  expect(end()).toEqual({ state: "madeByBlocked", payload: { link }, told: [] });
  actor.send(closeFriendRequest.create());
  expect(end()).toEqual({ state: "noFriendLinkOpen", payload: undefined, told: [] });
});

test("Ben's friends list is full, and the accept is not taken", async () => {
  const error = new CoreError(FriendError.LIST_FULL, "the friends list is full");
  const actor = make.create({
    port: { ...port, acceptLink: () => Promise.resolve([error, null]) },
  });
  const end = watchWalk(actor);
  actor.send(followFriendLink.create({ link }));
  actor.send(acceptFriend.create());
  await actor.settled();
  expect(end()).toEqual({ state: "acceptNotSaved", payload: { link, why: "listFull" }, told: [] });
});

test("Ben opens the link again before the app has read that the accept waits", () => {
  const actor = make.create({ port });
  const end = watchWalk(actor);
  actor.send(followFriendLink.create({ link }));
  actor.send(acceptsRead.create({ accepted: [waiting(link)] }));
  expect(end()).toEqual({ state: "waitingToTellFriend", payload: { link }, told: [] });
});

test("Ben opens Kari's link while the accept of Anders's is being saved, and it shows after", async () => {
  const actor = make.create({ port });
  const end = watchWalk(actor);
  actor.send(followFriendLink.create({ link }));
  actor.send(acceptFriend.create());
  actor.send(followFriendLink.create({ link: fromKari }));
  await actor.settled();
  expect(end()).toEqual({ state: "showingFriendRequest", payload: { link: fromKari }, told: [] });
  expect(actor.snapshot().context).toEqual({ accepted: [waiting(link)] });
});

test("Ben gives up on an accept that couldn't be saved, and Kari's link shows", async () => {
  const error = new CoreError("TIMEOUT", "timed out");
  const actor = make.create({
    port: { ...port, acceptLink: () => Promise.resolve([error, null]) },
  });
  const end = watchWalk(actor);
  actor.send(followFriendLink.create({ link }));
  actor.send(acceptFriend.create());
  actor.send(followFriendLink.create({ link: fromKari }));
  await actor.settled();
  expect(end()).toEqual({ state: "acceptNotSaved", payload: { link, why: "failed" }, told: [] });
  actor.send(closeFriendRequest.create());
  expect(end()).toEqual({
    state: "showingFriendRequest",
    payload: { link: fromKari },
    told: ["forgetAccept"],
  });
});

test("Ben sees Anders's real ID once they're friends, and none before", async () => {
  const { actor, end } = await accepted();
  expect(actor.snapshot().context.words).toBeUndefined();
  actor.send(
    acceptsRead.create({
      accepted: [{ ...link, state: "friends", identity: anders }, waiting(fromKari)],
    }),
  );
  await actor.settled();
  expect(end().payload).toEqual({ link: { ...link, state: "friends", identity: anders } });
  expect(actor.snapshot().context.words).toBe(idOf(anders));
  actor.send(acceptsRead.create({ accepted: [{ ...link, state: "friends", identity: anders }] }));
  expect(actor.snapshot().context.words).toBe(idOf(anders));
  actor.send(closeFriendRequest.create());
  expect(actor.snapshot().context.words).toBeUndefined();
});
