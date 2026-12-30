import { describe, expect, test, vi } from "vite-plus/test";
import { onOutput } from "@mantaq/sugar";
import type { SyncStatus } from "@justus/core";
import type { Reply } from "./actor-utils";
import { type PeopleChange, peopleBusy, peopleMachine, peopleViewModel } from "./people-machine";

vi.mock("../gateway", () => ({ gateway: {} }));

const OK: Reply<object> = [undefined, { ok: true }];
const failed = (message: string, code?: string): Reply<object> => [
  Object.assign(new Error(message), code === undefined ? {} : { code }),
  undefined,
];
const gone = { ask: "justus.photos/ask-gone", offer: "justus.photos/offer-gone" };

const remove: PeopleChange = { kind: "remove", folderId: "f1", memberKey: "k1" };
const makeViewer: PeopleChange = { kind: "makeViewer", folderId: "f1", memberKey: "k1" };
const letAdd: PeopleChange = { kind: "letAdd", folderId: "f1", memberKey: "k1", name: "Ben" };
const takeBack: PeopleChange = {
  kind: "takeBackInvite",
  folderId: "f1",
  identity: "i1",
  name: "Sam",
};
const putAway: PeopleChange = {
  kind: "putAskAway",
  folderId: "f1",
  memberKey: "k1",
  askedAt: 2,
  name: "Ben",
};
const sharingOff: PeopleChange = {
  kind: "setSharing",
  folderId: "f1",
  memberKey: "k1",
  isOn: false,
};
const every = [
  { change: remove, call: "removeMember", args: ["f1", "k1"] },
  {
    change: sharingOff,
    call: "setSharing",
    args: [{ folderId: "f1", memberKey: "k1", isOn: false }],
  },
  { change: makeViewer, call: "makeViewer", args: ["f1", "k1"] },
  { change: letAdd, call: "makeMember", args: ["f1", "k1"] },
  { change: takeBack, call: "takeBackOffer", args: ["f1", "i1"] },
  { change: putAway, call: "putAskAway", args: ["f1", { memberKey: "k1", askedAt: 2 }] },
];

/** A people machine whose gateway answers every call with `answer`. */
function start(answer: () => Promise<Reply<object>> = async () => OK) {
  const calls: { call: string; args: unknown[] }[] = [];
  function answered(call: string) {
    return (...args: unknown[]) => {
      calls.push({ call, args });
      return answer();
    };
  }
  const gateway = Object.fromEntries(every.map(({ call }) => [call, answered(call)]));
  const actor = peopleMachine.create({ gateway: gateway as never });
  const outputs: { type: string; payload?: unknown }[] = [];
  onOutput(actor, ({ type, payload }) => outputs.push({ type, payload }));
  const send = (type: string, payload?: unknown) => actor.send({ type, payload } as never);
  const change = (what: PeopleChange) => send("CHANGE_PEOPLE", what);
  const stateNow = () => actor.snapshot().path[0];
  const partNow = () => actor.snapshot().context.invitePart;
  return { actor, calls, outputs, send, change, stateNow, partNow };
}

/** The view model on the People page of `albumId`. */
function pageOf(actor: ReturnType<typeof start>["actor"], albumId = "f1") {
  const status = {
    name: "Ann",
    folder: { id: albumId, role: "creator" },
    members: [{ key: "me", name: "Ann", admin: true, connected: true }],
  } as unknown as SyncStatus;
  return peopleViewModel(actor.snapshot(), {
    status,
    requests: [],
    friends: {},
    presence: { now: 0 },
  });
}

const never = () => new Promise<Reply<object>>(() => {});

describe.each(every)("$change.kind", ({ change, call, args }) => {
  test("makes one call, and tells the view once it is saved", async () => {
    const people = start();
    people.change(change);
    expect(people.stateNow()).toBe("savingChange");
    await people.actor.settled();
    expect(people.calls).toEqual([{ call, args }]);
    expect(people.stateNow()).toBe("resting");
    expect(people.outputs).toEqual([{ type: "PEOPLE_CHANGED", payload: change }]);
  });

  test("a failure tells the view, never that it is saved, and the change can be tried again", async () => {
    const people = start(async () => failed("disk full"));
    people.change(change);
    await people.actor.settled();
    expect(people.stateNow()).toBe("changeNotSaved");
    expect(people.outputs).toEqual([{ type: "PEOPLE_NOT_CHANGED", payload: change }]);
    people.change(change);
    expect(people.stateNow()).toBe("savingChange");
    const page = pageOf(people.actor);
    expect([page.error, page.takeBackError]).toEqual([null, null]);
  });

  test("a rejected call is a failure, not a crash", async () => {
    const people = start(() => Promise.reject(new Error("offline")));
    people.change(change);
    await people.actor.settled();
    expect(people.stateNow()).toBe("changeNotSaved");
  });

  test("the people are busy while it saves, and another change is not started", () => {
    const people = start(never);
    people.change(change);
    people.change(remove);
    expect(people.calls).toHaveLength(1);
    expect(peopleBusy(people.actor.snapshot())).toBe(true);
    expect(pageOf(people.actor).busy).toBe(true);
  });
});

describe("a call that has nothing left to do", () => {
  test.each([
    { change: takeBack, code: gone.offer },
    { change: putAway, code: gone.ask },
  ])("$change.kind of something already gone ends quietly", async ({ change, code }) => {
    const people = start(async () => failed("gone", code));
    people.change(change);
    await people.actor.settled();
    expect(people.stateNow()).toBe("resting");
    expect(people.outputs).toEqual([]);
  });

  test.each([
    { reply: failed("nope", "justus.photos/already-enrolled") },
    { reply: failed("already enrolled") },
  ])("someone who can already add photos counts as let ($reply.0)", async ({ reply }) => {
    const people = start(async () => reply);
    people.change(letAdd);
    await people.actor.settled();
    expect(people.stateNow()).toBe("resting");
    expect(people.outputs).toEqual([{ type: "PEOPLE_CHANGED", payload: letAdd }]);
  });

  test.each([
    { change: remove, code: gone.offer },
    { change: makeViewer, code: "justus.photos/already-enrolled" },
    { change: takeBack, code: gone.ask },
    { change: putAway, code: gone.offer },
  ])("the code of another change is a failure for $change.kind", async ({ change, code }) => {
    const people = start(async () => failed("no", code));
    people.change(change);
    await people.actor.settled();
    expect(people.stateNow()).toBe("changeNotSaved");
  });
});

describe("where a failure shows", () => {
  async function failedPeople(change: PeopleChange, message = "not the Admin") {
    const people = start(async () => failed(message));
    people.change(change);
    await people.actor.settled();
    return people;
  }

  test.each([
    { change: remove, isRemoveFailed: true },
    { change: makeViewer, isRemoveFailed: false },
    { change: letAdd, isRemoveFailed: false },
  ])("$change.kind: with the members", async ({ change, isRemoveFailed }) => {
    const { actor } = await failedPeople(change);
    expect(pageOf(actor)).toMatchObject({
      error: "not the Admin",
      isRemoveFailed,
      takeBackError: null,
    });
  });

  test("takeBackInvite: with the invited friends, away from the members", async () => {
    const { actor } = await failedPeople(takeBack);
    expect(pageOf(actor)).toMatchObject({ error: null, takeBackError: "not the Admin" });
  });

  test("putAskAway: not on the page, since a toast says it", async () => {
    const { actor } = await failedPeople(putAway);
    expect(pageOf(actor)).toMatchObject({ error: null, takeBackError: null });
  });

  test("an error without words still shows", async () => {
    const { actor } = await failedPeople(remove, "");
    expect(pageOf(actor).error).toBe("unknown error");
  });

  test.each([remove, makeViewer, letAdd, takeBack])(
    "$kind: not on another album's page, and still on its own",
    async (change) => {
      const { actor } = await failedPeople(change);
      const other = pageOf(actor, "f2");
      expect(other).toMatchObject({ error: null, takeBackError: null, isRemoveFailed: false });
      const own = pageOf(actor);
      expect(own.error ?? own.takeBackError).toBe("not the Admin");
    },
  );

  test("leaving its page forgets it; leaving another album's page does not", async () => {
    const { actor, send, stateNow } = await failedPeople(remove);
    send("FORGET_FAILURE", { folderId: "f2" });
    expect(pageOf(actor).error).toBe("not the Admin");
    send("FORGET_FAILURE", { folderId: "f1" });
    expect(stateNow()).toBe("resting");
    expect(pageOf(actor).error).toBeNull();
  });

  test("a page left while the change saves: the change goes on, and its failure waits for the album", async () => {
    let answer: (reply: Reply<object>) => void = () => {};
    const people = start(() => new Promise((resolve) => (answer = resolve)));
    people.change(remove);
    people.send("FORGET_FAILURE", { folderId: "f1" });
    expect(people.stateNow()).toBe("savingChange");
    answer(failed("not the Admin"));
    await people.actor.settled();
    expect(pageOf(people.actor, "f2").error).toBeNull();
    expect(pageOf(people.actor).error).toBe("not the Admin");
  });
});

describe("the invite sheet", () => {
  test("opens on the link, shows the time and the QR code, and goes back to the link", () => {
    const { send, partNow } = start();
    send("OPEN_INVITE");
    const parts = [partNow()];
    for (const part of ["time", "qr", "link"]) {
      send("SHOW_INVITE_PART", { part });
      parts.push(partNow());
    }
    expect(parts).toEqual(["link", "time", "qr", "link"]);
  });

  test("a part does not open a closed sheet", () => {
    const { send, partNow } = start();
    send("SHOW_INVITE_PART", { part: "qr" });
    expect(partNow()).toBeUndefined();
    send("OPEN_INVITE");
    send("CLOSE_INVITE");
    send("SHOW_INVITE_PART", { part: "time" });
    expect(partNow()).toBeUndefined();
  });

  test("a link that was not copied is kept until one is copied or the sheet opens again", () => {
    const { actor, send } = start();
    const uncopied = () => actor.snapshot().context.uncopiedEndsAt;
    send("OPEN_INVITE");
    send("LINK_NOT_COPIED", { endsAt: 1000 });
    expect(uncopied()).toBe(1000);
    send("LINK_COPIED");
    expect(uncopied()).toBeUndefined();
    send("LINK_NOT_COPIED", { endsAt: 2000 });
    send("CLOSE_INVITE");
    send("OPEN_INVITE");
    expect(uncopied()).toBeUndefined();
  });

  test("opens, changes and closes while a change saves, which goes on", () => {
    const { send, change, stateNow, partNow } = start(never);
    change(remove);
    send("OPEN_INVITE");
    send("SHOW_INVITE_PART", { part: "qr" });
    expect(partNow()).toBe("qr");
    send("CLOSE_INVITE");
    expect(partNow()).toBeUndefined();
    expect(stateNow()).toBe("savingChange");
  });

  test("opens after a change that was not saved, and the error stays", async () => {
    const { actor, send, change, partNow } = start(async () => failed("not the Admin"));
    change(remove);
    await actor.settled();
    send("OPEN_INVITE");
    expect(partNow()).toBe("link");
    expect(pageOf(actor).error).toBe("not the Admin");
  });
});

test("the view model names the album and its Admin, also without a status", () => {
  const { actor } = start();
  expect(pageOf(actor)).toMatchObject({
    busy: false,
    error: null,
    isAdmin: true,
    myName: "Ann",
    folder: { id: "f1" },
  });
  const deps = { status: null, requests: [], friends: {}, presence: { now: 0 } };
  const page = peopleViewModel(actor.snapshot(), deps);
  expect(page).toMatchObject({ isAdmin: false, folder: null, myName: "" });
});
