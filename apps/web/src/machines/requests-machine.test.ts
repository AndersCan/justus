import { acceptAllKeys, isSharingOn, requestsMachine, requestsViewModel } from "./requests-machine";
import { describe, expect, test, vi } from "vite-plus/test";
import type { JoinRequest } from "@justus/core";
import { onOutput } from "@mantaq/sugar";

vi.mock("../gateway", () => ({
  gateway: { logs: { view: vi.fn(), clear: vi.fn() } },
}));

const request = (folderId: string, requesterKey: string, viaInvite = false) =>
  ({
    folderId,
    requesterKey,
    requesterName: requesterKey,
    requesterIdentity: identityOf(requesterKey),
    viaInvite,
  }) as unknown as JoinRequest;
/** The identity a row for this person shows; each person has their own. */
const identityOf = (requesterKey: string) => `id-${requesterKey}`;

const refresh = () => ({ type: "REFRESH" }) as never;
const retry = () => ({ type: "RETRY" }) as never;
interface AcceptAllAsViewers {
  folderId: string;
  requesterKeys: string[];
  askedBy?: Record<string, string | undefined>;
}

function acceptAll(options: AcceptAllAsViewers) {
  return {
    type: "ACCEPT_ALL" as const,
    payload: {
      askedBy: Object.fromEntries(options.requesterKeys.map((k) => [k, identityOf(k)])),
      ...options,
      role: "reader" as const,
    },
  };
}
const confirm = () => ({ type: "CONFIRM_ACCEPT_ALL" }) as never;
const cancel = () => ({ type: "CANCEL_ACCEPT_ALL" }) as never;
const respond = (
  folderId: string,
  requesterKey: string,
  role: "reader" | "member" = "member",
  requesterIdentity = identityOf(requesterKey),
) =>
  ({
    type: "RESPOND",
    payload: { folderId, requesterKey, role, requesterIdentity },
  }) as never;

interface SetupOptions {
  requests?: () => Promise<[unknown, unknown]>;
  respond?: (...answer: [string, string, boolean, string?]) => Promise<[unknown, unknown]>;
}

function setup(options: SetupOptions = {}) {
  const port = {
    requests: vi.fn(
      options.requests ??
        (async () =>
          [null, { requests: [request("f1", "k1", true), request("f1", "k2")] }] as never),
    ),
    respond: vi.fn(options.respond ?? (async () => [null, { ok: true }] as never)),
  };
  const actor = requestsMachine.create({ gateway: port as never });
  return { actor, port };
}

describe("requests machine factory", () => {
  test("refresh loads the requests", async () => {
    const { actor } = setup();
    actor.send(refresh());
    expect(actor.state.name).toBe("loadingRequests");
    await actor.settled();
    expect(actor.state.name).toBe("showingRequests");
    expect(actor.snapshot().context.requests.map((r) => r.requesterKey)).toEqual(["k1", "k2"]);
  });

  test("a failed refresh shows the error", async () => {
    const { actor } = setup({ requests: async () => [new Error("offline"), null] });
    actor.send(refresh());
    await actor.settled();
    expect(actor.state.name).toBe("couldNotLoadRequests");
    expect(actor.snapshot().context.error).toBe("offline");
  });

  test("an answer without data is an error", async () => {
    const { actor } = setup({ requests: async () => [null, null] });
    actor.send(refresh());
    await actor.settled();
    expect(actor.snapshot().context.error).toBe("requests returned no data");
  });

  test("retry clears the error and loads again", async () => {
    let fail = true;
    const { actor } = setup({
      requests: async () =>
        fail ? [new Error("offline"), null] : [null, { requests: [request("f1", "k1")] }],
    });
    actor.send(refresh());
    await actor.settled();
    fail = false;
    actor.send(retry());
    expect(actor.state.name).toBe("loadingRequests");
    expect(actor.snapshot().context.error).toBeNull();
    await actor.settled();
    expect(actor.state.name).toBe("showingRequests");
    expect(actor.snapshot().context.requests).toHaveLength(1);
  });

  test("refresh after an error clears it", async () => {
    let fail = true;
    const { actor } = setup({
      requests: async () => (fail ? [new Error("offline"), null] : [null, { requests: [] }]),
    });
    actor.send(refresh());
    await actor.settled();
    fail = false;
    actor.send(refresh());
    expect(actor.snapshot().context.error).toBeNull();
    await actor.settled();
    expect(actor.state.name).toBe("showingRequests");
  });

  test("accepting removes that request", async () => {
    const { actor, port } = setup();
    actor.send(refresh());
    await actor.settled();
    actor.send(respond("f1", "k1"));
    expect(actor.state.name).toBe("sendingAnswers");
    await actor.settled();
    expect(port.respond).toHaveBeenCalledWith("f1", "k1", true, "member", identityOf("k1"));
    expect(actor.state.name).toBe("showingRequests");
    expect(actor.snapshot().context.requests.map((r) => r.requesterKey)).toEqual(["k2"]);
  });

  test("accepting as a Viewer sends the reader role", async () => {
    const { actor, port } = setup();
    actor.send(refresh());
    await actor.settled();
    actor.send(respond("f1", "k1", "reader"));
    await actor.settled();
    expect(port.respond).toHaveBeenCalledWith("f1", "k1", true, "reader", identityOf("k1"));
  });

  test("a failed answer keeps the request and shows the error", async () => {
    const { actor } = setup({ respond: async () => [new Error("not the owner"), null] });
    actor.send(refresh());
    await actor.settled();
    actor.send(respond("f1", "k1"));
    await actor.settled();
    expect(actor.state.name).toBe("couldNotSendAnswer");
    expect(actor.snapshot().context.error).toBe("not the owner");
    expect(actor.snapshot().context.requests).toHaveLength(2);
    expect(requestsViewModel(actor.snapshot()).settled).toBe(true);
  });

  test("from couldNotSendAnswer, RESPOND sends again and REFRESH reloads", async () => {
    const { actor } = setup({ respond: async () => [new Error("not the owner"), null] });
    actor.send(refresh());
    await actor.settled();
    actor.send(respond("f1", "k1"));
    await actor.settled();
    actor.send(respond("f1", "k1"));
    expect(actor.state.name).toBe("sendingAnswers");
    expect(actor.snapshot().context.error).toBeNull();
    await actor.settled();
    expect(actor.state.name).toBe("couldNotSendAnswer");
    actor.send(refresh());
    expect(actor.state.name).toBe("loadingRequests");
    await actor.settled();
    expect(actor.state.name).toBe("couldNotSendAnswer");
  });

  test("a sent answer announces who is in and how", async () => {
    const { actor } = setup();
    const sent: unknown[] = [];
    onOutput(actor, (e) => {
      if (e.type === "ANSWER_SENT") sent.push(e.payload);
    });
    actor.send(refresh());
    await actor.settled();
    actor.send(respond("f1", "k1", "reader"));
    await actor.settled();
    actor.send(respond("f1", "k2"));
    await actor.settled();
    expect(sent).toEqual([
      {
        folderId: "f1",
        requesterName: "k1",
        requesterIdentity: "id-k1",
        role: "reader",
      },
      {
        folderId: "f1",
        requesterName: "k2",
        requesterIdentity: "id-k2",
        role: "member",
      },
    ]);
  });

  test("who was let in is known before the answer goes, and forgotten when the page changes", async () => {
    const { actor, port } = setup();
    const letIn = () => actor.snapshot().context.letIn.map((r) => r.requesterKey);
    actor.send(refresh());
    await actor.settled();
    actor.send(respond("f1", "k1", "reader"));
    expect(letIn()).toEqual(["k1"]);
    await actor.settled();
    const second = { folderId: "f1", requesterKey: "k2" };
    actor.send({ type: "HOLD_DECLINE", payload: second } as never);
    actor.send({ type: "UNDO_DECLINE", payload: second } as never);
    expect(letIn()).toEqual(["k1"]);
    actor.send({ type: "FORGET_LET_IN" } as never);
    expect(letIn()).toEqual([]);
    const before = actor.snapshot();
    actor.send({ type: "FORGET_LET_IN" } as never);
    expect(actor.snapshot().context).toBe(before.context);

    port.respond.mockResolvedValueOnce([new Error("invoke timeout"), null] as never);
    actor.send(respond("f1", "k2", "reader"));
    await actor.settled();
    expect(actor.state.name).toBe("couldNotSendAnswer");
    expect(letIn()).toEqual(["k2"]);
    actor.send({ type: "FORGET_LET_IN" } as never);
    expect(letIn()).toEqual([]);
    expect(actor.state.name).toBe("couldNotSendAnswer");
  });

  test("a failed answer is kept: the view model names it and nothing is announced", async () => {
    const { actor } = setup({ respond: async () => [new Error("invoke timeout"), null] });
    const sent: string[] = [];
    onOutput(actor, (e) => sent.push(e.type));
    actor.send(refresh());
    await actor.settled();
    actor.send(respond("f1", "k1"));
    await actor.settled();
    expect(requestsViewModel(actor.snapshot()).failedAnswer).toEqual({
      folderId: "f1",
      requesterKey: "k1",
    });
    expect(sent).toEqual([]);
  });

  test("Retry after a failed answer sends the same answer again", async () => {
    const { actor, port } = setup();
    port.respond.mockResolvedValueOnce([new Error("invoke timeout"), null] as never);
    const sent: string[] = [];
    onOutput(actor, (e) => sent.push(e.type));
    actor.send(refresh());
    await actor.settled();
    actor.send(respond("f1", "k1", "reader"));
    await actor.settled();
    expect(actor.state.name).toBe("couldNotSendAnswer");
    actor.send(retry());
    expect(actor.state.name).toBe("sendingAnswers");
    expect(actor.snapshot().context.error).toBeNull();
    await actor.settled();
    expect(port.respond).toHaveBeenCalledTimes(2);
    expect(port.respond).toHaveBeenNthCalledWith(1, "f1", "k1", true, "reader", identityOf("k1"));
    expect(port.respond).toHaveBeenNthCalledWith(2, "f1", "k1", true, "reader", identityOf("k1"));
    expect(actor.state.name).toBe("showingRequests");
    expect(actor.snapshot().context.requests.map((r) => r.requesterKey)).toEqual(["k2"]);
    expect(requestsViewModel(actor.snapshot()).failedAnswer).toBeNull();
    expect(sent).toEqual(["ANSWER_SENT"]);
  });

  /** Yes to k1 did not go through, and why is on their card. */
  async function withFailedAnswer(options: SetupOptions = {}) {
    const failing: SetupOptions = { respond: async () => [new Error("no connection"), null] };
    const made = setup({ ...failing, ...options });
    made.actor.send(refresh());
    await made.actor.settled();
    made.actor.send(respond("f1", "k1"));
    await made.actor.settled();
    function shown() {
      const { failedAnswer, error } = requestsViewModel(made.actor.snapshot());
      return { asker: failedAnswer?.requesterKey, error };
    }
    return { ...made, shown };
  }
  const failedForK1 = { asker: "k1", error: "no connection" };

  test("a reload keeps a failed answer and its error, also while it is under way", async () => {
    const { actor, shown } = await withFailedAnswer();
    expect(shown()).toEqual(failedForK1);
    actor.send(refresh());
    expect(shown()).toEqual(failedForK1);
    await actor.settled();
    expect(actor.state.name).toBe("couldNotSendAnswer");
    expect(shown()).toEqual(failedForK1);
  });

  test("a failed answer and its error come back after a reload that failed", async () => {
    const { actor, port, shown } = await withFailedAnswer();
    port.requests.mockResolvedValueOnce([new Error("not loaded"), null] as never);
    actor.send(refresh());
    await actor.settled();
    expect(shown()).toEqual({ asker: undefined, error: "not loaded" });
    actor.send(retry());
    expect(shown()).toEqual(failedForK1);
    await actor.settled();
    expect(shown()).toEqual(failedForK1);
  });

  test("Retry while the list reloads sends the failed answer again, and the list reloads after it", async () => {
    const { actor, port, shown } = await withFailedAnswer();
    port.respond.mockResolvedValueOnce([null, { ok: true }] as never);
    actor.send(refresh());
    actor.send(retry());
    expect(actor.state.name).toBe("sendingAnswers");
    expect(shown()).toEqual({ asker: undefined, error: null });
    await actor.settled();
    expect(port.respond).toHaveBeenCalledTimes(2);
    expect(port.requests).toHaveBeenCalledTimes(3);
    expect(actor.state.name).toBe("showingRequests");
    expect(shown()).toEqual({ asker: undefined, error: null });
  });

  test("a Retry that fails too goes on with the reload it cut short, and shows who came", async () => {
    const { actor, port, shown } = await withFailedAnswer();
    actor.send(refresh());
    port.requests.mockResolvedValueOnce([
      null,
      { requests: [request("f1", "k1"), request("f1", "k3")] },
    ] as never);
    actor.send(retry());
    await actor.settled();
    expect(actor.snapshot().context.requests.map((r) => r.requesterKey)).toEqual(["k1", "k3"]);
    expect(actor.state.name).toBe("couldNotSendAnswer");
    expect(shown()).toEqual(failedForK1);
  });

  test("opening Accept all and cancelling it keeps a failed answer", async () => {
    const { actor, shown } = await withFailedAnswer();
    actor.send(acceptAll({ folderId: "f1", requesterKeys: ["k1", "k2"] }));
    actor.send(cancel());
    await actor.settled();
    expect(shown()).toEqual(failedForK1);
  });

  test("a failed answer is not shown on the card of somebody who asks as another person", async () => {
    const { actor, port, shown } = await withFailedAnswer();
    const other = { ...request("f1", "k1"), requesterIdentity: "somebody else" };
    port.requests.mockResolvedValueOnce([null, { requests: [other] }] as never);
    actor.send(refresh());
    await actor.settled();
    expect(shown()).toEqual({ asker: undefined, error: null });
  });

  test("a failed answer is forgotten once its person asks no more", async () => {
    const { actor, port, shown } = await withFailedAnswer();
    port.requests.mockResolvedValueOnce([null, { requests: [request("f1", "k2")] }] as never);
    actor.send(refresh());
    await actor.settled();
    expect(actor.state.name).toBe("showingRequests");
    expect(shown()).toEqual({ asker: undefined, error: null });
  });

  test("the next answer takes the place of a failed one", async () => {
    const { actor, port, shown } = await withFailedAnswer();
    port.respond.mockResolvedValueOnce([null, { ok: true }] as never);
    actor.send(respond("f1", "k2"));
    await actor.settled();
    actor.send(refresh());
    await actor.settled();
    expect(shown()).toEqual({ asker: undefined, error: null });
  });
});

describe("a reload asked for while the phone is busy", () => {
  type Answer = [unknown, unknown];
  function list(...keys: string[]): Answer {
    return [null, { requests: keys.map((key) => request("f1", key)) }];
  }
  /** Each load and each answer waits until the test lets it through. */
  function held() {
    const loads: ((answer: Answer) => void)[] = [];
    const answers: ((answer: Answer) => void)[] = [];
    const made = setup({
      requests: () => new Promise((resolve) => loads.push(resolve)),
      respond: () => new Promise((resolve) => answers.push(resolve)),
    });
    const outputs: string[] = [];
    made.actor.on("output", { fn: (e) => void outputs.push(e.type) });
    made.actor.send(refresh());
    function keys() {
      return made.actor.snapshot().context.requests.map((asked) => asked.requesterKey);
    }
    return { ...made, loads, answers, outputs, keys };
  }
  async function shown(...keys: string[]) {
    const made = held();
    made.loads[0]!(list(...keys));
    await made.actor.settled();
    return made;
  }

  test("during a load: one more load follows, however often it was asked", async () => {
    const { actor, port, loads, keys } = held();
    actor.send(refresh());
    actor.send(refresh());
    loads[0]!(list("k1"));
    await vi.waitFor(() => expect(port.requests).toHaveBeenCalledTimes(2));
    expect(actor.state.name).toBe("loadingRequests");
    loads[1]!(list("k1"));
    await actor.settled();
    expect(actor.state.name).toBe("showingRequests");
    expect(port.requests).toHaveBeenCalledTimes(2);
    expect(keys()).toEqual(["k1"]);
  });

  test("during a reload that brings a new ask: it is announced and one more load follows", async () => {
    const { actor, port, loads, outputs } = await shown();
    actor.send(refresh());
    actor.send(refresh());
    loads[1]!(list("k1"));
    await vi.waitFor(() => expect(port.requests).toHaveBeenCalledTimes(3));
    expect(outputs).toEqual(["REQUESTS_ARRIVED"]);
    loads[2]!(list("k1"));
    await actor.settled();
    expect(actor.state.name).toBe("showingRequests");
    expect(port.requests).toHaveBeenCalledTimes(3);
  });

  test("during a load that fails: one more load follows instead of the error", async () => {
    const { actor, port, loads } = held();
    actor.send(refresh());
    loads[0]!([new Error("offline"), null]);
    await vi.waitFor(() => expect(port.requests).toHaveBeenCalledTimes(2));
    expect(requestsViewModel(actor.snapshot()).error).toBeNull();
    loads[1]!([new Error("still offline"), null]);
    await actor.settled();
    expect(actor.state.name).toBe("couldNotLoadRequests");
    expect(requestsViewModel(actor.snapshot()).error).toBe("still offline");
    expect(port.requests).toHaveBeenCalledTimes(2);
  });

  for (const [how, answer, output] of [
    ["goes through", [null, { ok: true }], "ANSWER_SENT"],
    [
      "was already cancelled",
      [{ code: "justus.photos/request-cancelled" }, null],
      "REQUEST_CANCELLED_BEFORE_ANSWER",
    ],
  ] as const) {
    test(`while an answer that ${how} is sent: the list is loaded again`, async () => {
      const { actor, port, loads, answers, outputs, keys } = await shown("k1", "k2");
      actor.send(respond("f1", "k1"));
      actor.send(refresh());
      expect(actor.state.name).toBe("sendingAnswers");
      answers[0]!(answer as unknown as Answer);
      await vi.waitFor(() => expect(port.requests).toHaveBeenCalledTimes(2));
      expect(outputs).toEqual([output]);
      loads[1]!(list("k2"));
      await actor.settled();
      expect(actor.state.name).toBe("showingRequests");
      expect(port.requests).toHaveBeenCalledTimes(2);
      expect(keys()).toEqual(["k2"]);
    });
  }
});

describe("a tap while the list reloads", () => {
  /** The list is on screen and the reload that started after it waits until the test lets it through. */
  async function reloading(...keys: string[]) {
    const reloads: ((answer: [unknown, unknown]) => void)[] = [];
    const listed: [unknown, unknown] = [
      null,
      { requests: keys.map((key) => request("f1", key, true)) },
    ];
    const made = setup({
      requests: vi
        .fn(() => new Promise<[unknown, unknown]>((resolve) => reloads.push(resolve)))
        .mockResolvedValueOnce(listed),
    });
    made.actor.send(refresh());
    await made.actor.settled();
    made.actor.send(refresh());
    expect(made.actor.state.name).toBe("loadingRequests");
    return { ...made, reloads };
  }

  test("Accept is sent for the person tapped, and the list loads again after it", async () => {
    const { actor, port, reloads } = await reloading("k1", "k2");
    actor.send(respond("f1", "k2"));
    // The reload that was under way comes back with another order: too late to matter.
    reloads[0]!([null, { requests: [request("f1", "k2", true), request("f1", "k1", true)] }]);
    await vi.waitFor(() => expect(reloads).toHaveLength(2));
    expect(port.respond.mock.calls.map((call) => (call as unknown[])[1])).toEqual(["k2"]);
    reloads[1]!([null, { requests: [request("f1", "k1", true)] }]);
    await actor.settled();
    const vm = requestsViewModel(actor.snapshot());
    expect(vm.state).toBe("showingRequests");
    expect(vm.requests.map((asked) => asked.requesterKey)).toEqual(["k1"]);
  });

  test("Accept all opens its sheet with the people shown", async () => {
    const { actor } = await reloading("k1", "k2");
    actor.send({
      type: "ACCEPT_ALL",
      payload: { folderId: "f1", requesterKeys: ["k1", "k2"], role: "reader", askedBy: {} },
    });
    expect(requestsViewModel(actor.snapshot()).acceptAllSheet?.requesterKeys).toEqual(["k1", "k2"]);
  });

  test("after a reload that failed, Accept is still sent", async () => {
    const { actor, port, reloads } = await reloading("k1");
    reloads[0]!([new Error("offline"), null]);
    await actor.settled();
    expect(actor.state.name).toBe("couldNotLoadRequests");
    actor.send(respond("f1", "k1"));
    await vi.waitFor(() => expect(reloads).toHaveLength(2));
    expect(port.respond).toHaveBeenCalledTimes(1);
  });
});

describe("accept all as Viewers", () => {
  const three = [request("f1", "k1", true), request("f1", "k2", true), request("f1", "k3", true)];
  const load = async (list: JoinRequest[]) => {
    const s = setup({ requests: async () => [null, { requests: list }] });
    const outputs: { type: string; payload?: unknown }[] = [];
    // The stubbed reload hands back the answered people again; these tests are about the batch total.
    s.actor.on("output", {
      fn: (e) => void (e.type !== "REQUESTS_ARRIVED" && outputs.push(e as never)),
    });
    s.actor.send(refresh());
    await s.actor.settled();
    return { ...s, outputs };
  };

  test("sends a Viewer answer to each person in turn, then one total and a reload", async () => {
    const { actor, port, outputs } = await load([
      request("f1", "k1", true),
      request("f1", "k2", true),
      request("f2", "k9", true),
    ]);
    const gates: ((v: [unknown, unknown]) => void)[] = [];
    port.respond.mockImplementation(() => new Promise((res) => gates.push(res as never)));
    actor.send(acceptAll({ folderId: "f1", requesterKeys: ["k1", "k2"] }));
    actor.send(confirm());
    await Promise.resolve();
    expect(actor.state.name).toBe("sendingAnswers");
    expect(requestsViewModel(actor.snapshot()).responding).toBe(true);
    expect(port.respond).toHaveBeenCalledTimes(1);
    expect(port.respond).toHaveBeenLastCalledWith("f1", "k1", true, "reader", identityOf("k1"));
    gates[0]!([null, { ok: true }]);
    await vi.waitFor(() => expect(port.respond).toHaveBeenCalledTimes(2));
    expect(port.respond).toHaveBeenLastCalledWith("f1", "k2", true, "reader", identityOf("k2"));
    expect(actor.snapshot().context.requests.map((r) => r.requesterKey)).toEqual(["k2", "k9"]);
    gates[1]!([null, { ok: true }]);
    await actor.settled();
    expect(outputs).toEqual([
      { type: "ALL_ACCEPTED", payload: { count: 2, role: "reader", folderId: "f1" } },
    ]);
    expect(port.requests).toHaveBeenCalledTimes(2);
    expect(actor.state.name).toBe("showingRequests");
  });

  test("25 people waiting are all let in one after the other, each once, with one total", async () => {
    const keys = Array.from({ length: 25 }, (_, i) => `k${i + 1}`);
    const { actor, port, outputs } = await load(keys.map((key) => request("f1", key, true)));
    const waiting: number[] = [];
    let inFlight = 0;
    port.respond.mockImplementation(async () => {
      inFlight += 1;
      expect(inFlight).toBe(1);
      waiting.push(actor.snapshot().context.requests.length);
      await Promise.resolve();
      inFlight -= 1;
      return [null, { ok: true }] as never;
    });
    actor.send(acceptAll({ folderId: "f1", requesterKeys: keys }));
    actor.send(confirm());
    await actor.settled();
    expect(port.respond.mock.calls).toEqual(
      keys.map((key) => ["f1", key, true, "reader", identityOf(key)]),
    );
    expect(waiting).toEqual(keys.map((_, i) => 25 - i));
    expect(outputs).toEqual([
      { type: "ALL_ACCEPTED", payload: { count: 25, role: "reader", folderId: "f1" } },
    ]);
    expect(actor.snapshot().context.letIn.map((r) => r.requesterKey)).toEqual(keys);
    expect(port.requests).toHaveBeenCalledTimes(2);
  });

  test("Accept all opens a sheet naming the people and answers nobody", async () => {
    const { actor, port, outputs } = await load(three);
    actor.send(acceptAll({ folderId: "f1", requesterKeys: ["k1", "k2"] }));
    await actor.settled();
    expect(actor.state.name).toBe("confirmingAcceptAll");
    const vm = requestsViewModel(actor.snapshot());
    expect(vm.acceptAllSheet).toEqual({
      folderId: "f1",
      requesterKeys: ["k1", "k2"],
      role: "reader",
      askedBy: { k1: "id-k1", k2: "id-k2" },
    });
    expect(vm.responding).toBe(true);
    expect(port.respond).not.toHaveBeenCalled();
    expect(outputs).toEqual([]);
  });

  test("Cancel on the sheet answers nobody and reloads", async () => {
    const { actor, port, outputs } = await load(three);
    actor.send(acceptAll({ folderId: "f1", requesterKeys: ["k1", "k2"] }));
    actor.send(cancel());
    await actor.settled();
    expect(actor.state.name).toBe("showingRequests");
    expect(port.respond).not.toHaveBeenCalled();
    expect(port.requests).toHaveBeenCalledTimes(2);
    expect(requestsViewModel(actor.snapshot()).acceptAllSheet).toBeNull();
    expect(outputs).toEqual([]);
  });

  test("while the sheet is open refresh, answers, retry and a second Accept all change nothing", async () => {
    const { actor, port } = await load(three);
    actor.send(acceptAll({ folderId: "f1", requesterKeys: ["k1", "k2"] }));
    actor.send(refresh());
    actor.send(respond("f1", "k3"));
    actor.send(retry());
    actor.send(acceptAll({ folderId: "f1", requesterKeys: ["k3"] }));
    await actor.settled();
    expect(actor.state.name).toBe("confirmingAcceptAll");
    expect(requestsViewModel(actor.snapshot()).acceptAllSheet?.requesterKeys).toEqual(["k1", "k2"]);
    expect(port.respond).not.toHaveBeenCalled();
    expect(port.requests).toHaveBeenCalledTimes(1);
  });

  test("Accept on the sheet sends the identity each row showed, even if a later list names another", async () => {
    let list: JoinRequest[] = three;
    const { actor, port } = setup({
      requests: () => Promise.resolve([undefined, { requests: list }]),
    });
    actor.send(refresh());
    await actor.settled();
    actor.send(acceptAll({ folderId: "f1", requesterKeys: ["k1", "k2"] }));
    await actor.settled();
    list = [
      { ...request("f1", "k1", true), requesterIdentity: "id-other" },
      request("f1", "k2", true),
    ];
    actor.send(refresh());
    actor.send(confirm());
    await actor.settled();
    expect(port.requests).toHaveBeenCalledTimes(2); // the first load, then the reload after the answers
    expect(port.respond).toHaveBeenCalledWith("f1", "k1", true, "reader", "id-k1");
    expect(port.respond).toHaveBeenCalledWith("f1", "k2", true, "reader", "id-k2");
  });

  test("a row that leaves the list while the sheet is open is not answered on confirm", async () => {
    const { actor, port } = await load(three);
    actor.send(acceptAll({ folderId: "f1", requesterKeys: ["k1", "k2"] }));
    actor.send({ type: "HOLD_DECLINE", payload: { folderId: "f1", requesterKey: "k1" } } as never);
    actor.send(confirm());
    await actor.settled();
    expect(port.respond).toHaveBeenCalledTimes(1);
    expect(port.respond).toHaveBeenCalledWith("f1", "k2", true, "reader", "id-k2");
  });

  test("Confirm and Cancel with no sheet do nothing", async () => {
    const { actor, port } = await load(three);
    actor.send(confirm());
    actor.send(cancel());
    await actor.settled();
    expect(actor.state.name).toBe("showingRequests");
    expect(port.respond).not.toHaveBeenCalled();
    expect(port.requests).toHaveBeenCalledTimes(1);
  });

  test("only people still waiting in that album are answered, once each", async () => {
    const { actor, port, outputs } = await load([
      request("f1", "k1", true),
      request("f2", "k9", true),
    ]);
    actor.send(acceptAll({ folderId: "f1", requesterKeys: ["k1", "kGone", "k9", "k1"] }));
    actor.send(confirm());
    await actor.settled();
    expect(port.respond).toHaveBeenCalledTimes(1);
    expect(port.respond).toHaveBeenCalledWith("f1", "k1", true, "reader", identityOf("k1"));
    expect(outputs).toEqual([
      { type: "ALL_ACCEPTED", payload: { count: 1, role: "reader", folderId: "f1" } },
    ]);
  });

  test("with nobody still waiting nothing happens", async () => {
    const { actor, port } = await load(three);
    actor.send(acceptAll({ folderId: "f1", requesterKeys: ["kGone"] }));
    actor.send(confirm());
    await actor.settled();
    expect(actor.state.name).toBe("showingRequests");
    expect(port.respond).not.toHaveBeenCalled();
  });

  test("a connection error stops the batch with the rest still waiting and no toast", async () => {
    const { actor, port, outputs } = await load(three);
    port.respond
      .mockResolvedValueOnce([null, { ok: true }] as never)
      .mockResolvedValueOnce([new Error("invoke timeout for x"), null] as never);
    actor.send(acceptAll({ folderId: "f1", requesterKeys: ["k1", "k2", "k3"] }));
    actor.send(confirm());
    await actor.settled();
    expect(actor.state.name).toBe("couldNotSendAnswer");
    const vm = requestsViewModel(actor.snapshot());
    expect(vm.error).toBe("invoke timeout for x");
    expect(vm.failedAnswer?.requesterKey).toBe("k2");
    expect(port.respond).toHaveBeenCalledTimes(2);
    expect(vm.requests.map((r) => r.requesterKey)).toEqual(["k2", "k3"]);
    expect(outputs).toEqual([]);
  });

  test("Accept all after a stopped batch opens the sheet and clears the old error and stop", async () => {
    const { actor, port } = await load(three);
    port.respond
      .mockResolvedValueOnce([null, { ok: true }] as never)
      .mockResolvedValueOnce([new Error("invoke timeout"), null] as never);
    actor.send(acceptAll({ folderId: "f1", requesterKeys: ["k1", "k2", "k3"] }));
    actor.send(confirm());
    await actor.settled();
    expect(requestsViewModel(actor.snapshot()).failedAnswer?.requesterKey).toBe("k2");
    actor.send(acceptAll({ folderId: "f1", requesterKeys: ["k2", "k3"] }));
    expect(actor.state.name).toBe("confirmingAcceptAll");
    const vm = requestsViewModel(actor.snapshot());
    expect(vm.error).toBeNull();
    expect(vm.failedAnswer).toBeNull();
  });

  test("Retry resends the failed answer, goes on with those still waiting and counts the whole batch", async () => {
    const { actor, port, outputs } = await load(three);
    port.respond
      .mockResolvedValueOnce([null, { ok: true }] as never)
      .mockResolvedValueOnce([new Error("invoke timeout"), null] as never);
    actor.send(acceptAll({ folderId: "f1", requesterKeys: ["k1", "k2", "k3"] }));
    actor.send(confirm());
    await actor.settled();
    actor.send(retry());
    expect(actor.state.name).toBe("sendingAnswers");
    expect(actor.snapshot().context.error).toBeNull();
    await actor.settled();
    expect((port.respond.mock.calls as unknown as string[][]).map((c) => c[1])).toEqual([
      "k1",
      "k2",
      "k2",
      "k3",
    ]);
    expect(outputs.map((o) => o.payload)).toEqual([{ count: 3, role: "reader", folderId: "f1" }]);
    expect(actor.state.name).toBe("showingRequests");
  });

  test("Accept all as Collaborators sends Collaborator for everyone, Retry included, and says so", async () => {
    const sent: string[] = [];
    function answer(...[, requesterKey, , role]: [string, string, boolean, string?]) {
      sent.push(`${requesterKey}:${role}`);
      const failsOnce = requesterKey === "k2" && sent.length === 2;
      return Promise.resolve<[unknown, unknown]>(
        failsOnce ? [new Error("invoke timeout"), undefined] : [undefined, { ok: true }],
      );
    }
    function listThree() {
      return Promise.resolve<[unknown, unknown]>([undefined, { requests: three }]);
    }
    const { actor } = setup({ requests: listThree, respond: answer });
    const outputs: unknown[] = [];
    onOutput(actor, (e) => {
      if (e.type === "ALL_ACCEPTED") outputs.push(e.payload);
    });
    actor.send(refresh());
    await actor.settled();
    actor.send({
      type: "ACCEPT_ALL",
      payload: {
        folderId: "f1",
        requesterKeys: ["k1", "k2", "k3"],
        askedBy: { k1: "id-k1", k2: "id-k2", k3: "id-k3" },
        role: "member",
      },
    });
    actor.send(confirm());
    await actor.settled();
    actor.send(retry());
    await actor.settled();
    expect(sent).toEqual(["k1:member", "k2:member", "k2:member", "k3:member"]);
    expect(outputs).toEqual([{ count: 3, role: "member", folderId: "f1" }]);
  });

  test("a failure on the first answer stops with none sent, and Retry sends everyone", async () => {
    const { actor, port, outputs } = await load(three);
    port.respond.mockResolvedValueOnce([new Error("invoke timeout"), null] as never);
    actor.send(acceptAll({ folderId: "f1", requesterKeys: ["k1", "k2", "k3"] }));
    actor.send(confirm());
    await actor.settled();
    expect(actor.state.name).toBe("couldNotSendAnswer");
    actor.send(retry());
    await actor.settled();
    expect(outputs.map((o) => o.payload)).toEqual([{ count: 3, role: "reader", folderId: "f1" }]);
  });

  test("Retry after a stop and a refresh lets in only the person whose answer failed", async () => {
    const { actor, port, outputs } = await load(three);
    port.respond.mockResolvedValueOnce([new Error("invoke timeout"), null] as never);
    actor.send(acceptAll({ folderId: "f1", requesterKeys: ["k1", "k2", "k3"] }));
    actor.send(confirm());
    await actor.settled();
    actor.send(refresh());
    await actor.settled();
    expect(requestsViewModel(actor.snapshot()).failedAnswer?.requesterKey).toBe("k1");
    actor.send(retry());
    await actor.settled();
    expect(port.respond.mock.calls.map(([, asker]) => asker)).toEqual(["k1", "k1"]);
    expect(outputs.map((o) => o.payload)).toEqual([{ count: 1, role: "reader", folderId: "f1" }]);
  });

  test("answering one card after a stop forgets the batch", async () => {
    const { actor, port, outputs } = await load(three);
    port.respond.mockResolvedValueOnce([new Error("invoke timeout"), null] as never);
    actor.send(acceptAll({ folderId: "f1", requesterKeys: ["k1", "k2", "k3"] }));
    actor.send(confirm());
    await actor.settled();
    actor.send(respond("f1", "k2"));
    await actor.settled();
    expect(actor.state.name).toBe("showingRequests");
    expect(port.respond).toHaveBeenCalledTimes(2);
    expect(outputs.map((o) => o.type)).toEqual(["ANSWER_SENT"]);
    actor.send(retry());
    expect(actor.state.name).toBe("showingRequests");
    expect(port.respond).toHaveBeenCalledTimes(2);
  });

  test("accept all again after a stop starts a new batch", async () => {
    const { actor, port, outputs } = await load(three);
    port.respond.mockResolvedValueOnce([new Error("invoke timeout"), null] as never);
    actor.send(acceptAll({ folderId: "f1", requesterKeys: ["k1", "k2", "k3"] }));
    actor.send(confirm());
    await actor.settled();
    actor.send(acceptAll({ folderId: "f1", requesterKeys: ["k1", "k2"] }));
    actor.send(confirm());
    await actor.settled();
    expect(outputs.map((o) => o.payload)).toEqual([{ count: 2, role: "reader", folderId: "f1" }]);
  });

  test("a refresh during the batch is ignored and a newcomer is not answered", async () => {
    const { actor, port } = await load([request("f1", "k1", true), request("f1", "k2", true)]);
    port.requests.mockResolvedValue([null, { requests: [request("f1", "k3", true)] }] as never);
    actor.send(acceptAll({ folderId: "f1", requesterKeys: ["k1", "k2"] }));
    actor.send(confirm());
    actor.send(refresh());
    expect(actor.state.name).toBe("sendingAnswers");
    await actor.settled();
    expect((port.respond.mock.calls as unknown as string[][]).map((c) => c[1])).toEqual([
      "k1",
      "k2",
    ]);
    expect(actor.snapshot().context.requests.map((r) => r.requesterKey)).toEqual(["k3"]);
  });

  test("if the reload after the batch fails the total is still announced", async () => {
    const { actor, port, outputs } = await load([request("f1", "k1", true)]);
    port.requests.mockResolvedValue([new Error("offline"), null] as never);
    actor.send(acceptAll({ folderId: "f1", requesterKeys: ["k1"] }));
    actor.send(confirm());
    await actor.settled();
    expect(outputs.map((o) => o.payload)).toEqual([{ count: 1, role: "reader", folderId: "f1" }]);
    expect(actor.state.name).toBe("couldNotLoadRequests");
  });

  test("acceptAllKeys picks invite asks in one album, in order", () => {
    const list = [
      request("f1", "a", true),
      request("f1", "b", false),
      request("f2", "c", true),
      request("f1", "d", true),
      { folderId: "f1", requesterKey: "e", requesterName: "e" } as unknown as JoinRequest,
    ];
    expect(acceptAllKeys(list, "f1")).toEqual(["a", "d"]);
  });

  test("acceptAllKeys skips asks whose name equals a saved friend's", () => {
    const list = [
      request("f1", "a", true),
      { ...request("f1", "b", true), clash: "Dad" },
      request("f1", "c", true),
    ];
    expect(acceptAllKeys(list, "f1")).toEqual(["a", "c"]);
  });

  test("acceptAllKeys skips phones declined earlier", () => {
    const list = [
      request("f1", "a", true),
      { ...request("f1", "b", true), declinedEarlier: true },
      request("f1", "c", true),
    ];
    expect(acceptAllKeys(list, "f1")).toEqual(["a", "c"]);
  });

  test("acceptAllKeys skips phones removed earlier", () => {
    const list = [
      request("f1", "a", true),
      { ...request("f1", "b", true), removedEarlier: { name: "B", at: 1 } },
      request("f1", "c", true),
    ];
    expect(acceptAllKeys(list, "f1")).toEqual(["a", "c"]);
  });
});

describe("requestsViewModel", () => {
  test("initial snapshot", () => {
    const { actor } = setup();
    expect(requestsViewModel(actor.snapshot())).toEqual({
      requests: [],
      sharing: {},
      state: "requestsNotLoaded",
      responding: false,
      acceptAllSheet: null,
      failedAnswer: null,
      settled: false,
      error: null,
      fatal: false,
      letIn: [],
      declined: [],
      heldDeclines: [],
    });
  });

  test("responding while an answer is in flight", async () => {
    const { actor } = setup({ respond: () => new Promise(() => {}) });
    actor.send(refresh());
    await actor.settled();
    actor.send(respond("f1", "k1"));
    const vm = requestsViewModel(actor.snapshot());
    expect(vm.state).toBe("sendingAnswers");
    expect(vm.responding).toBe(true);
  });
});

describe("asks that arrive", () => {
  const at = (folderId: string, key: string, requestedAt: number) =>
    ({ ...request(folderId, key), requestedAt }) as JoinRequest;
  const maya = at("f1", "maya", 1);
  const ben = at("f1", "ben", 2);

  /** Loads each list in turn (one refresh each) and returns the keys announced per load. */
  const run = async (lists: (JoinRequest[] | Error)[]) => {
    let i = 0;
    const { actor } = setup({
      requests: async () => {
        const next = lists[i++];
        return next instanceof Error ? [next, null] : [null, { requests: next }];
      },
    });
    const arrived: string[][] = [];
    onOutput(actor, (e) => {
      if (e.type === "REQUESTS_ARRIVED")
        arrived.push(
          (e.payload as { requests: JoinRequest[] }).requests.map((r) => r.requesterKey),
        );
    });
    for (const list of lists) {
      actor.send(refresh());
      await actor.settled();
      if (list instanceof Error) actor.send(retry());
      await actor.settled();
    }
    return arrived;
  };

  test("asks already waiting at the first load are not announced", async () => {
    expect(await run([[maya]])).toEqual([]);
  });
  test("an ask on an empty list is announced", async () => {
    expect(await run([[], [maya]])).toEqual([["maya"]]);
  });
  test("only the new ask is announced", async () => {
    expect(await run([[maya], [maya, ben]])).toEqual([["ben"]]);
  });
  test("the same list again announces nothing", async () => {
    expect(await run([[maya], [maya]])).toEqual([]);
  });
  test("a re-ask with a later time is announced", async () => {
    expect(await run([[maya], [at("f1", "maya", 9)]])).toEqual([["maya"]]);
  });
  test("a failed first load, then a good one, is silent", async () => {
    expect(await run([new Error("offline"), [maya]])).toEqual([]);
  });
  test("a new ask that came during Accept all is announced, and the total still is", async () => {
    const lists = [[maya], [ben]];
    let i = 0;
    const { actor } = setup({
      requests: async () => [null, { requests: lists[Math.min(i++, 1)] }] as never,
    });
    const types: string[] = [];
    onOutput(actor, (e) => void types.push(e.type));
    actor.send(refresh());
    await actor.settled();
    actor.send(acceptAll({ folderId: "f1", requesterKeys: ["maya"] }));
    actor.send(confirm());
    await actor.settled();
    expect(types).toContain("REQUESTS_ARRIVED");
    expect(types.filter((type) => type === "ALL_ACCEPTED")).toEqual(["ALL_ACCEPTED"]);
  });
});

describe("a request the joiner cancelled", () => {
  const cancelled = [
    { code: "justus.photos/request-cancelled", message: "The request was cancelled" },
    null,
  ];
  const named = (folderId: string, requesterKey: string, requesterName: string) =>
    ({ ...request(folderId, requesterKey, true), requesterName }) as JoinRequest;

  async function loaded(list: JoinRequest[], answer: (key: string) => [unknown, unknown]) {
    const s = setup({ requests: async () => [null, { requests: list }] });
    s.port.respond.mockImplementation((async (_f: string, key: string) => answer(key)) as never);
    const outputs: { type: string; payload?: unknown }[] = [];
    s.actor.on("output", {
      fn: (e) => void (e.type !== "REQUESTS_ARRIVED" && outputs.push(e as never)),
    });
    s.actor.send(refresh());
    await s.actor.settled();
    return { ...s, outputs };
  }

  test("an answer to a cancelled request takes the card off and says who cancelled", async () => {
    const { actor, outputs } = await loaded(
      [named("f1", "k1", "Sam"), named("f1", "k2", "Ola")],
      () => cancelled as never,
    );
    actor.send(respond("f1", "k1"));
    await actor.settled();
    expect(actor.state.name).toBe("showingRequests");
    expect(actor.snapshot().context.requests.map((r) => r.requesterKey)).toEqual(["k2"]);
    expect(actor.snapshot().context.error).toBeNull();
    expect(outputs).toEqual([
      { type: "REQUEST_CANCELLED_BEFORE_ANSWER", payload: { requesterName: "Sam" } },
    ]);
  });

  test("a card with no name falls back to They", async () => {
    const { actor, outputs } = await loaded([named("f1", "k1", "")], () => cancelled as never);
    actor.send(respond("f1", "k1"));
    await actor.settled();
    expect(outputs[0]!.payload).toEqual({ requesterName: "They" });
  });

  test("Accept all skips a cancelled person and counts the rest, with the role picked", async () => {
    const { actor, port, outputs } = await loaded(
      [named("f1", "k1", "Sam"), named("f1", "k2", "Ola")],
      (key) => (key === "k1" ? (cancelled as never) : [null, { ok: true }]),
    );
    actor.send({
      type: "ACCEPT_ALL",
      payload: {
        folderId: "f1",
        requesterKeys: ["k1", "k2"],
        askedBy: { k1: "id-k1", k2: "id-k2" },
        role: "member",
      },
    });
    actor.send(confirm());
    await actor.settled();
    expect(outputs).toEqual([
      { type: "ALL_ACCEPTED", payload: { count: 1, role: "member", folderId: "f1" } },
    ]);
    expect(port.respond).toHaveBeenCalledTimes(2);
  });

  test("Accept all with everyone cancelled announces no count", async () => {
    const { actor, port, outputs } = await loaded(
      [named("f1", "k1", "Sam"), named("f1", "k2", "Ola")],
      () => cancelled as never,
    );
    actor.send(acceptAll({ folderId: "f1", requesterKeys: ["k1", "k2"] }));
    actor.send(confirm());
    await actor.settled();
    expect(outputs).toEqual([]);
    expect(port.respond).toHaveBeenCalledTimes(2);
    expect(actor.state.name).toBe("showingRequests");
  });

  test("an error with another code still keeps the request", async () => {
    const { actor, outputs } = await loaded([named("f1", "k1", "Sam")], () => [
      { code: "other", message: "boom" },
      null,
    ]);
    actor.send(respond("f1", "k1"));
    await actor.settled();
    expect(actor.state.name).toBe("couldNotSendAnswer");
    expect(actor.snapshot().context.requests).toHaveLength(1);
    expect(outputs).toEqual([]);
  });
});

describe("held decline", () => {
  const hold = (k: string) =>
    ({ type: "HOLD_DECLINE", payload: { folderId: "f1", requesterKey: k } }) as never;
  test("a reload while a Decline is held keeps that card away; once sent it is forgotten", async () => {
    const { actor } = setup();
    actor.send(refresh());
    await actor.settled();
    actor.send(hold("k1"));
    actor.send(refresh());
    await actor.settled();
    expect(actor.snapshot().context.requests.map((r) => r.requesterKey)).toEqual(["k2"]);
    actor.send({ type: "DECLINE_SENT", payload: { folderId: "f1", requesterKey: "k1" } } as never);
    expect(actor.snapshot().context.heldDeclines).toEqual([]);
    actor.send(refresh());
    await actor.settled();
    expect(actor.snapshot().context.requests.map((r) => r.requesterKey)).toEqual(["k1", "k2"]);
  });

  const sent = (k: string) =>
    ({ type: "DECLINE_SENT", payload: { folderId: "f1", requesterKey: k } }) as never;
  const kept = (requesterKey: string, folderId = "f1") => ({
    folderId,
    requesterKey,
    requesterName: requesterKey,
    declinedAt: 5,
  });
  const keptKeys = (a: { snapshot: () => Parameters<typeof requestsViewModel>[0] }) =>
    requestsViewModel(a.snapshot()).declined.map((d) => `${d.folderId} ${d.requesterKey}`);

  test("a declined person is held until the No is sent", async () => {
    const { actor } = setup();
    actor.send(refresh());
    await actor.settled();
    actor.send(hold("k1"));
    const heldKeys = () =>
      requestsViewModel(actor.snapshot()).heldDeclines.map((r) => r.requesterKey);
    expect(heldKeys()).toEqual(["k1"]);
    actor.send(sent("k1"));
    expect(heldKeys()).toEqual([]);
  });

  test("a load gives the kept Nos; one still held shows only as held, and leaving the page keeps them", async () => {
    const { actor } = setup({
      requests: () =>
        Promise.resolve([
          null,
          {
            requests: [request("f1", "k1", true), request("f1", "k2")],
            declined: [kept("k1"), kept("k1", "f2")],
          },
        ]),
    });
    actor.send(refresh());
    await actor.settled();
    actor.send(hold("k1"));
    expect(keptKeys(actor)).toEqual(["f2 k1"]);
    actor.send(sent("k1"));
    expect(keptKeys(actor)).toEqual(["f1 k1", "f2 k1"]);
    actor.send(respond("f1", "k2"));
    await actor.settled();
    actor.send({ type: "FORGET_LET_IN" } as never);
    expect(actor.snapshot().context.letIn).toEqual([]);
    expect(keptKeys(actor)).toEqual(["f1 k1", "f2 k1"]);
  });

  test("an answer without kept Nos has none", async () => {
    const { actor } = setup();
    actor.send(refresh());
    await actor.settled();
    expect(keptKeys(actor)).toEqual([]);
  });

  test("hold emits and removes", async () => {
    const { actor } = setup();
    const out: unknown[] = [];
    onOutput(actor, (e) => out.push(e));
    actor.send(refresh());
    await actor.settled();
    actor.send(hold("k1"));
    expect(actor.snapshot().context.requests.map((r) => r.requesterKey)).toEqual(["k2"]);
    expect(out).toHaveLength(1);
    actor.send({ type: "UNDO_DECLINE", payload: { folderId: "f1", requesterKey: "k1" } } as never);
    expect(actor.state.name).toBe("showingRequests");
    expect(actor.snapshot().context.requests.map((r) => r.requesterKey)).toEqual(["k1", "k2"]);
  });
});

describe("Sharing switch on a card", () => {
  const asked = (requesterKey: string, requestedAt: number, extra: Partial<JoinRequest> = {}) =>
    ({ ...request("f1", requesterKey), requestedAt, ...extra }) as JoinRequest;
  const setSharing = (requesterKey: string, isOn: boolean) =>
    ({ type: "SET_SHARING", payload: { folderId: "f1", requesterKey, isOn } }) as never;

  test("is on by default, and off for a request with isSharingOff", async () => {
    const { actor } = setup({
      requests: async () => [
        null,
        { requests: [asked("k1", 1), asked("k2", 1, { isSharingOff: true })] },
      ],
    });
    actor.send(refresh());
    await actor.settled();
    const { context } = actor.snapshot();
    expect(isSharingOn(context, asked("k1", 1))).toBe(true);
    expect(isSharingOn(context, asked("k2", 1, { isSharingOff: true }))).toBe(false);
  });

  test("SET_SHARING moves the switch", async () => {
    const { actor } = setup();
    actor.send(refresh());
    await actor.settled();
    actor.send(setSharing("k1", false));
    expect(isSharingOn(actor.snapshot().context, asked("k1", 1))).toBe(false);
    actor.send(setSharing("k1", true));
    expect(isSharingOn(actor.snapshot().context, asked("k1", 1))).toBe(true);
  });

  test("Accept sends the switch as the 6th argument only when it was moved, true for off", async () => {
    const { actor, port } = setup();
    actor.send(refresh());
    await actor.settled();
    actor.send(respond("f1", "k1"));
    await actor.settled();
    expect(port.respond.mock.calls[0]).toHaveLength(5);
    actor.send(refresh());
    await actor.settled();
    actor.send(setSharing("k2", false));
    actor.send(respond("f1", "k2"));
    await actor.settled();
    expect(port.respond).toHaveBeenLastCalledWith(
      "f1",
      "k2",
      true,
      "member",
      identityOf("k2"),
      true,
    );
  });

  test("Accept all passes each card's switch", async () => {
    const { actor, port } = setup({
      requests: async () => [null, { requests: [asked("k1", 1), asked("k2", 1)] }],
    });
    actor.send(refresh());
    await actor.settled();
    actor.send(setSharing("k1", false));
    actor.send(acceptAll({ folderId: "f1", requesterKeys: ["k1", "k2"] }));
    actor.send(confirm());
    await actor.settled();
    expect(port.respond.mock.calls.map((call) => call.slice(1))).toEqual([
      ["k1", true, "reader", identityOf("k1"), true],
      ["k2", true, "reader", identityOf("k2")],
    ]);
  });

  test("a newer ask of the same person starts with a new switch", async () => {
    let lists: JoinRequest[] = [asked("k1", 1)];
    const { actor } = setup({ requests: async () => [null, { requests: lists }] });
    actor.send(refresh());
    await actor.settled();
    actor.send(setSharing("k1", false));
    expect(isSharingOn(actor.snapshot().context, asked("k1", 1))).toBe(false);
    lists = [asked("k1", 2)];
    actor.send(refresh());
    await actor.settled();
    expect(isSharingOn(actor.snapshot().context, asked("k1", 2))).toBe(true);
  });

  test("a reload keeps the switch of an ask that still waits", async () => {
    const { actor } = setup({ requests: async () => [null, { requests: [asked("k1", 1)] }] });
    actor.send(refresh());
    await actor.settled();
    actor.send(setSharing("k1", false));
    actor.send(refresh());
    await actor.settled();
    expect(isSharingOn(actor.snapshot().context, asked("k1", 1))).toBe(false);
  });
});
