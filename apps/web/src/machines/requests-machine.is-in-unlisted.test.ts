import { requestsMachine } from "./requests-machine";
import { describe, expect, test, vi } from "vite-plus/test";
import type { JoinRequest } from "@justus/core";
import { onOutput } from "@mantaq/sugar";

vi.mock("../gateway", () => ({
  gateway: { logs: { view: vi.fn(), clear: vi.fn() } },
}));

const request = (folderId: string, requesterKey: string, viaInvite = false) =>
  ({ folderId, requesterKey, requesterName: requesterKey, viaInvite }) as unknown as JoinRequest;

const refresh = () => ({ type: "REFRESH" }) as never;
const respond = (
  folderId: string,
  requesterKey: string,
  approve: boolean,
  role: "reader" | "member" = "member",
) => ({ type: "RESPOND", payload: { folderId, requesterKey, approve, role } }) as never;

interface MemberList {
  folderId: string;
  keys: string[];
}

function membersSeen(list: MemberList) {
  return { type: "MEMBERS_SEEN", payload: list } as never;
}

function setup() {
  const port = {
    requests: vi.fn(
      async () => [null, { requests: [request("f1", "k1", true), request("f1", "k2")] }] as never,
    ),
    respond: vi.fn(async () => [null, { ok: true }] as never),
  };
  const actor = requestsMachine.create({ gateway: port as never });
  return { actor, port };
}

/** Loads the requests and accepts each key on album f1; the card is the last one accepted. */
async function accepted(...keys: string[]) {
  const { actor } = setup();
  const left: unknown[] = [];
  onOutput(actor, (e) => {
    if (e.type === "ACCEPTED_PERSON_LEFT") left.push(e.payload);
  });
  actor.send(refresh());
  await actor.settled();
  for (const key of keys) {
    actor.send(respond("f1", key, true));
    await actor.settled();
  }
  const card = () => actor.snapshot().context.accepted?.requesterKey ?? null;
  return { actor, card, left };
}

describe("the is-in card when the person was never listed", () => {
  test("two member lists in a row without them clear the card", async () => {
    const { actor, card, left } = await accepted("k1");
    actor.send(membersSeen({ folderId: "f1", keys: ["k0"] }));
    actor.send(membersSeen({ folderId: "f1", keys: ["k0"] }));
    expect(card()).toBeNull();
    expect(left).toEqual([{ folderId: "f1", requesterKey: "k1" }]);
  });

  test("one member list without them keeps the card", async () => {
    const { actor, card, left } = await accepted("k1");
    actor.send(membersSeen({ folderId: "f1", keys: ["k0"] }));
    expect(card()).toBe("k1");
    expect(left).toEqual([]);
  });

  test("a list that named them, then one that does not, clears the card at once", async () => {
    const { actor, card, left } = await accepted("k1");
    actor.send(membersSeen({ folderId: "f1", keys: ["k0", "k1"] }));
    actor.send(membersSeen({ folderId: "f1", keys: ["k0"] }));
    expect(card()).toBeNull();
    expect(left).toEqual([{ folderId: "f1", requesterKey: "k1" }]);
  });

  test("a new Accept starts the count again for the new card", async () => {
    const { actor, card } = await accepted("k1");
    actor.send(membersSeen({ folderId: "f1", keys: ["k0"] }));
    actor.send(respond("f1", "k2", true));
    await actor.settled();
    actor.send(membersSeen({ folderId: "f1", keys: ["k0"] }));
    expect(card()).toBe("k2");
  });

  test("a No to someone else does not start the count again", async () => {
    const { actor, card } = await accepted("k1");
    actor.send(membersSeen({ folderId: "f1", keys: ["k0"] }));
    actor.send(respond("f1", "k2", false));
    await actor.settled();
    actor.send(membersSeen({ folderId: "f1", keys: ["k0"] }));
    expect(card()).toBeNull();
  });
});
