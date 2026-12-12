import { type AlbumKeyContext, albumKeyMachine } from "./album-key-machine";
import { expectAllStatesReached, expectNoDesignErrors, type InspectTarget } from "@mantaq/inspect";
import { recordRuns } from "@mantaq/inspect/record";
import { describe, expect, test } from "vite-plus/test";

const make = recordRuns(albumKeyMachine);

type Walker = ReturnType<typeof make.create>;

async function send(actor: Walker, ...events: Parameters<Walker["send"]>[0][]) {
  for (const step of events) actor.send(step);
  await actor.settled();
}

interface RemovedOptions {
  keyId: string;
}

function letIn(identity: string) {
  return { type: "personLetIn", payload: { identity } } as const;
}

function removed(identity: string, options: RemovedOptions) {
  return { type: "personRemoved", payload: { identity, keyId: options.keyId } } as const;
}

const madeK1 = { type: "albumMade", payload: { keyId: "k1" } } as const;
const noKeysYet: AlbumKeyContext = { current: "", earlier: [], sealedTo: [] };

test("Nils makes Hytta, and it has a key before anyone is let in", async () => {
  const actor = make.create();
  await send(actor, madeK1);
  expect({ state: actor.state.name, context: actor.snapshot().context }).toEqual({
    state: "keyed",
    context: { current: "k1", earlier: [], sealedTo: [] },
  });
});

test("Ben asks before Hytta has a key, and nobody is let in yet", async () => {
  const actor = make.create();
  await send(actor, letIn("Ben"));
  expect({ state: actor.state.name, context: actor.snapshot().context }).toEqual({
    state: "noKeyYet",
    context: noKeysYet,
  });
});

test("Nils lets Ben in, and Ben's entry is sealed to the current key", async () => {
  const actor = make.create();
  await send(actor, madeK1, letIn("Ben"));
  expect(actor.snapshot().context).toEqual({ current: "k1", earlier: [], sealedTo: ["Ben"] });
});

test("Nils lets Ben in twice, and Ben is listed once", async () => {
  const actor = make.create();
  await send(actor, madeK1, letIn("Ben"), letIn("Ben"));
  expect(actor.snapshot().context).toEqual({ current: "k1", earlier: [], sealedTo: ["Ben"] });
});

test("Nils lets Ben in, then removes him: the album gets k2 and Ben's entry goes", async () => {
  const actor = make.create();
  await send(actor, madeK1, letIn("Ben"), removed("Ben", { keyId: "k2" }));
  expect({ state: actor.state.name, context: actor.snapshot().context }).toEqual({
    state: "keyed",
    context: { current: "k2", earlier: ["k1"], sealedTo: [] },
  });
});

test("Removing Ben with the album's current key changes nothing", async () => {
  const actor = make.create();
  await send(actor, madeK1, letIn("Ben"), removed("Ben", { keyId: "k1" }));
  expect(actor.snapshot().context).toEqual({ current: "k1", earlier: [], sealedTo: ["Ben"] });
});

test("Removing Ben again, with the same key, changes nothing", async () => {
  const actor = make.create();
  await send(
    actor,
    madeK1,
    letIn("Ben"),
    removed("Ben", { keyId: "k2" }),
    removed("Ben", { keyId: "k2" }),
  );
  expect({ state: actor.state.name, context: actor.snapshot().context }).toEqual({
    state: "keyed",
    context: { current: "k2", earlier: ["k1"], sealedTo: [] },
  });
});

test("Nils removes Ben and then Ana, and the older keys are kept oldest first", async () => {
  const actor = make.create();
  await send(actor, madeK1, letIn("Ben"), letIn("Ana"), removed("Ben", { keyId: "k2" }));
  const afterBen = actor.snapshot().context;
  await send(actor, removed("Ana", { keyId: "k3" }));
  expect({ afterBen, afterAna: actor.snapshot().context }).toEqual({
    afterBen: { current: "k2", earlier: ["k1"], sealedTo: ["Ana"] },
    afterAna: { current: "k3", earlier: ["k1", "k2"], sealedTo: [] },
  });
});

const target: InspectTarget = {
  machine: albumKeyMachine,
  payloads: {
    albumMade: [{ keyId: "k1" }],
    personLetIn: [{ identity: "Ben" }],
    personRemoved: [{ identity: "Ben", keyId: "k2" }],
  },
  tests: [
    {
      name: "Nils lets Ben in, then removes him",
      steps: [
        { kind: "event" as const, event: "albumMade", payload: { keyId: "k1" } },
        { kind: "event" as const, event: "personLetIn", payload: { identity: "Ben" } },
        {
          kind: "event" as const,
          event: "personRemoved",
          payload: { identity: "Ben", keyId: "k2" },
        },
      ],
    },
  ],
};

describe("album key design", () => {
  test("has no design errors", () => {
    expect(() => expectNoDesignErrors(target)).not.toThrow();
  });
  test("reaches every state", () => {
    expect(() => expectAllStatesReached(target)).not.toThrow();
  });
});
