import { recordRuns } from "@mantaq/inspect/record";
import { expect, test } from "vite-plus/test";
import { blocksMachine } from "./blocks-machine";

const make = recordRuns(blocksMachine);

const port = {
  list: async () => [null, { blocked: [] }] as [null, unknown],
  add: async (identity: string, name: string) =>
    [null, { blocked: { identity, name, at: 1 } }] as [null, unknown],
  remove: async () => [null, { removed: true }] as [null, unknown],
};

/** Starts the machine with the fake port, overriding some of its calls. */
const start = (overrides: Partial<typeof port> = {}) =>
  make.create({ port: { ...port, ...overrides } as never });

test("Anna loads her blocked list and blocks Kim", async () => {
  const actor = start();
  await actor.settled();
  actor.send({ type: "BLOCK", payload: { identity: "kim", name: "Kim" } });
  await actor.settled();
  expect(actor.state.name).toBe("blocksIdle");
  expect(actor.snapshot().context.blocked).toEqual({ kim: "Kim" });
});

test("Anna unblocks Ben", async () => {
  const actor = start({
    list: async () => [null, { blocked: [{ identity: "ben", name: "Ben", at: 1 }] }],
  });
  await actor.settled();
  actor.send({ type: "UNBLOCK", payload: { identity: "ben" } });
  await actor.settled();
  expect(actor.state.name).toBe("blocksIdle");
  expect(actor.snapshot().context.blocked).toEqual({});
});

test("Anna's block of Kim fails and the list stays as it was", async () => {
  const actor = start({ add: async () => [new Error("full"), null] as never });
  await actor.settled();
  actor.send({ type: "BLOCK", payload: { identity: "kim", name: "Kim" } });
  await actor.settled();
  expect(actor.state.name).toBe("blocksIdle");
  expect(actor.snapshot().context.blocked).toEqual({});
});

test("Anna's unblock of Ben fails and Ben stays blocked", async () => {
  const actor = start({
    list: async () => [null, { blocked: [{ identity: "ben", name: "Ben", at: 1 }] }],
    remove: async () => [new Error("locked"), null] as never,
  });
  await actor.settled();
  actor.send({ type: "UNBLOCK", payload: { identity: "ben" } });
  await actor.settled();
  expect(actor.state.name).toBe("blocksIdle");
  expect(actor.snapshot().context.blocked).toEqual({ ben: "Ben" });
});
