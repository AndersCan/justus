import { describe, expect, test, vi } from "vite-plus/test";
import type { JoinRequest } from "@justus/core";
import { requestsMachine, type RequestsActor } from "../requests-machine";
import { type DeclineStore, keepHeldDeclines } from "./held-declines";

vi.mock("../../gateway", () => ({ gateway: { logs: { view: vi.fn(), clear: vi.fn() } } }));

const ev = (type: string, payload?: unknown) => ({ type, payload }) as never;

const request = (folderId: string, requesterKey: string, requestedAt = 100) =>
  ({
    folderId,
    requesterKey,
    requesterName: requesterKey,
    folderName: "Trip",
    shareKey: "share",
    requestedAt,
    viaInvite: true,
  }) as unknown as JoinRequest;

/** One tab's storage, as a plain map. */
function tabStore() {
  const items = new Map<string, string>();
  const store: DeclineStore = {
    getItem: (key) => items.get(key) ?? null,
    setItem: (key, value) => void items.set(key, value),
    removeItem: (key) => void items.delete(key),
  };
  return { store, items };
}

/** One page load: a requests actor that is fed `list` by the server and keeps its Nos in `store`. */
function pageLoad(list: JoinRequest[], store: DeclineStore) {
  const respond = vi.fn(
    async (_folderId: string, _requesterKey: string, _approve: boolean, _role?: undefined) =>
      [null, null] as [unknown, unknown],
  );
  const port = {
    requests: vi.fn(async () => [null, { requests: list }] as never),
    respond,
  };
  const actor: RequestsActor = requestsMachine.create({ gateway: port as never });
  keepHeldDeclines(actor, {
    store,
    send: async (sent) => {
      const [error] = await respond(sent.folderId, sent.requesterKey, false, undefined);
      if (error) return;
      actor.send(ev("DECLINE_SENT", { folderId: sent.folderId, requesterKey: sent.requesterKey }));
    },
  });
  async function open() {
    actor.send(ev("REFRESH"));
    await actor.settled();
    await new Promise((done) => setTimeout(done, 0));
  }
  return { actor, respond, open };
}

const shownKeys = (actor: RequestsActor) =>
  actor.snapshot().context.requests.map((r) => r.requesterKey);

describe("a No held when the page reloads", () => {
  test("declined is sent once and no card shows", async () => {
    const { store } = tabStore();
    const list = [request("f1", "k1"), request("f1", "k2")];
    const before = pageLoad(list, store);
    await before.open();
    before.actor.send(ev("HOLD_DECLINE", { folderId: "f1", requesterKey: "k1" }));
    // the reload comes before the toast closes

    const after = pageLoad(list, store);
    await after.open();
    expect(after.respond).toHaveBeenCalledTimes(1);
    expect(after.respond).toHaveBeenCalledWith("f1", "k1", false, undefined);
    expect(shownKeys(after.actor)).toEqual(["k2"]);
  });

  test("decline, Undo, reload: the card shows", async () => {
    const { store } = tabStore();
    const list = [request("f1", "k1"), request("f1", "k2")];
    const before = pageLoad(list, store);
    await before.open();
    before.actor.send(ev("HOLD_DECLINE", { folderId: "f1", requesterKey: "k1" }));
    before.actor.send(ev("UNDO_DECLINE", { folderId: "f1", requesterKey: "k1" }));

    const after = pageLoad(list, store);
    await after.open();
    expect(after.respond).not.toHaveBeenCalled();
    expect(shownKeys(after.actor)).toEqual(["k1", "k2"]);
  });

  test("decline, newer ask, reload: the new card shows and the old No is dropped", async () => {
    const { store, items } = tabStore();
    const before = pageLoad([request("f1", "k1", 100)], store);
    await before.open();
    before.actor.send(ev("HOLD_DECLINE", { folderId: "f1", requesterKey: "k1" }));

    const after = pageLoad([request("f1", "k1", 200)], store);
    await after.open();
    expect(after.respond).not.toHaveBeenCalled();
    expect(shownKeys(after.actor)).toEqual(["k1"]);
    expect(after.actor.snapshot().context.requests[0]?.requestedAt).toBe(200);
    expect(items.has("justus:held-declines")).toBe(false);
  });

  test("a plain ask made again on a clock that went back: the new card shows and the old No is dropped", async () => {
    const { store } = tabStore();
    function plain(at: number) {
      return { ...request("f1", "k1", at), viaInvite: false };
    }
    const before = pageLoad([plain(200)], store);
    await before.open();
    before.actor.send(ev("HOLD_DECLINE", { folderId: "f1", requesterKey: "k1" }));

    const after = pageLoad([plain(100)], store);
    await after.open();
    expect(after.respond).not.toHaveBeenCalled();
    expect(shownKeys(after.actor)).toEqual(["k1"]);
  });

  test("an older copy of an invite ask is not a new ask: the No is sent", async () => {
    const { store } = tabStore();
    const before = pageLoad([request("f1", "k1", 200)], store);
    await before.open();
    before.actor.send(ev("HOLD_DECLINE", { folderId: "f1", requesterKey: "k1" }));

    const after = pageLoad([request("f1", "k1", 100)], store);
    await after.open();
    expect(after.respond).toHaveBeenCalledOnce();
  });

  test("a newer ask after a reload: declining it waits for Undo, and Undo brings the card back", async () => {
    const { store } = tabStore();
    const before = pageLoad([request("f1", "k1", 100)], store);
    await before.open();
    before.actor.send(ev("HOLD_DECLINE", { folderId: "f1", requesterKey: "k1" }));

    const after = pageLoad([request("f1", "k1", 200)], store);
    await after.open();
    after.actor.send(ev("HOLD_DECLINE", { folderId: "f1", requesterKey: "k1" }));
    await after.actor.settled();
    await new Promise((done) => setTimeout(done, 0));
    expect(after.respond).not.toHaveBeenCalled();
    expect(shownKeys(after.actor)).toEqual([]);

    after.actor.send(ev("UNDO_DECLINE", { folderId: "f1", requesterKey: "k1" }));
    await after.actor.settled();
    expect(after.respond).not.toHaveBeenCalled();
    expect(shownKeys(after.actor)).toEqual(["k1"]);
  });

  test("a stored entry that is not a list of requests is ignored", async () => {
    const { store, items } = tabStore();
    items.set("justus:held-declines", '{"not":"a list"}');
    const after = pageLoad([request("f1", "k1")], store);
    await after.open();
    expect(after.respond).not.toHaveBeenCalled();
    expect(shownKeys(after.actor)).toEqual(["k1"]);
  });
});
