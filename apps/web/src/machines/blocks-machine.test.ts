import { describe, expect, test, vi } from "vite-plus/test";
import { blockedPeople, blocksMachine, isBlocked, type BlocksPort } from "./blocks-machine";

vi.mock("../gateway", () => ({
  gateway: {
    blocks: {
      list: vi.fn(async () => [null, { blocked: [] }]),
      add: vi.fn(async (identity: string, name: string) => [
        null,
        { blocked: { identity, name, at: 1 } },
      ]),
      remove: vi.fn(async () => [null, { removed: true }]),
    },
  },
}));

type Reply = () => Promise<[unknown, unknown]>;

const block = (identity = "k1", name = "Kim") =>
  ({ type: "BLOCK", payload: { identity, name } }) as never;
const unblock = (identity = "k1") => ({ type: "UNBLOCK", payload: { identity } }) as never;

async function setup(options: { list?: Reply; add?: Reply; remove?: Reply } = {}) {
  const port = {
    list: vi.fn(options.list ?? (async () => [null, { blocked: [] }] as [null, unknown])),
    add: vi.fn(
      options.add ??
        (async (identity: string, name: string) =>
          [null, { blocked: { identity, name, at: 1 } }] as [null, unknown]),
    ),
    remove: vi.fn(options.remove ?? (async () => [null, { removed: true }] as [null, unknown])),
  };
  const actor = blocksMachine.create({ port: port as unknown as BlocksPort });
  const outputs: unknown[] = [];
  actor.on("output", { fn: (e: unknown) => outputs.push(e) } as never);
  await actor.settled();
  return { actor, port, outputs };
}

describe("blocks machine", () => {
  test("loads the blocked list on start", async () => {
    const { actor, port } = await setup({
      list: async () => [null, { blocked: [{ identity: "ben", name: "Ben", at: 1 }] }],
    });
    expect(port.list).toHaveBeenCalledTimes(1);
    expect(actor.state.name).toBe("blocksIdle");
    expect(actor.snapshot().context.blocked).toEqual({ ben: "Ben" });
    expect(isBlocked(actor.snapshot(), "ben")).toBe(true);
    expect(blockedPeople(actor.snapshot().context.blocked)).toEqual([
      { identity: "ben", name: "Ben" },
    ]);
  });

  test("a failed load leaves nobody blocked and the machine usable", async () => {
    const errSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    const { actor } = await setup({ list: async () => [new Error("offline"), null] });
    expect(actor.state.name).toBe("blocksIdle");
    expect(actor.snapshot().context.blocked).toEqual({});
    errSpy.mockRestore();
  });

  test("blocking a person adds them to the list", async () => {
    const { actor, port, outputs } = await setup();
    actor.send(block("k1", "Kim"));
    expect(actor.state.name).toBe("savingBlock");
    await actor.settled();
    expect(port.add).toHaveBeenCalledWith("k1", "Kim");
    expect(actor.state.name).toBe("blocksIdle");
    expect(isBlocked(actor.snapshot(), "k1")).toBe(true);
    expect(outputs).toEqual([]);
  });

  test("blocking someone already blocked does nothing", async () => {
    const { actor, port } = await setup({
      list: async () => [null, { blocked: [{ identity: "k1", name: "Kim", at: 1 }] }],
    });
    actor.send(block("k1", "Kim"));
    expect(actor.state.name).toBe("blocksIdle");
    await actor.settled();
    expect(port.add).not.toHaveBeenCalled();
  });

  test("unblocking a person removes them from the list", async () => {
    const { actor, port } = await setup({
      list: async () => [null, { blocked: [{ identity: "k1", name: "Kim", at: 1 }] }],
    });
    actor.send(unblock("k1"));
    expect(actor.state.name).toBe("removingBlock");
    await actor.settled();
    expect(port.remove).toHaveBeenCalledWith("k1");
    expect(actor.state.name).toBe("blocksIdle");
    expect(isBlocked(actor.snapshot(), "k1")).toBe(false);
  });

  test("a person blocked by one phone counts as blocked by each, and Unblock ends every entry", async () => {
    const kims = [
      { identity: "new", name: "Kim", at: 1, otherPhones: ["old"] },
      { identity: "ben", name: "Ben", at: 1 },
    ];
    const { actor, port } = await setup({ list: async () => [null, { blocked: kims }] });
    expect(["old", "new", "k1"].map((each) => isBlocked(actor.snapshot(), each))).toEqual([
      true,
      true,
      false,
    ]);
    actor.send(block("old", "Kim"));
    await actor.settled();
    expect(port.add).not.toHaveBeenCalled();
    actor.send(unblock("old"));
    await actor.settled();
    expect(port.remove).toHaveBeenCalledWith("old");
    expect(actor.snapshot().context.blocked).toEqual({ ben: "Ben" });
  });

  test("reading the list again finds whose phones are whose now, and a failure keeps the list", async () => {
    const errSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    const { actor, port } = await setup();
    actor.send(block("new", "Kim"));
    await actor.settled();
    expect(isBlocked(actor.snapshot(), "old")).toBe(false);
    const kim = { identity: "new", name: "Kim", at: 1, otherPhones: ["old"] };
    port.list.mockResolvedValueOnce([null, { blocked: [kim] }]);
    for (const _time of ["answered", "failed"]) {
      actor.send({ type: "REFRESH_BLOCKS" } as never);
      await actor.settled();
      expect(isBlocked(actor.snapshot(), "old")).toBe(true);
      port.list.mockResolvedValueOnce([new Error("offline"), null]);
    }
    errSpy.mockRestore();
  });

  test("unblocking someone not blocked does nothing", async () => {
    const { actor, port } = await setup();
    actor.send(unblock("nobody"));
    expect(actor.state.name).toBe("blocksIdle");
    await actor.settled();
    expect(port.remove).not.toHaveBeenCalled();
  });

  test("a failed block keeps the list and tells the app the name", async () => {
    const { actor, outputs } = await setup({ add: async () => [new Error("full"), null] });
    actor.send(block("k1", "Kim"));
    await actor.settled();
    expect(actor.state.name).toBe("blocksIdle");
    expect(actor.snapshot().context.blocked).toEqual({});
    expect(outputs).toEqual([
      expect.objectContaining({ type: "PERSON_NOT_BLOCKED", payload: { name: "Kim" } }),
    ]);
  });

  test("a failed unblock keeps the person blocked and tells the app the name", async () => {
    const { actor, outputs } = await setup({
      list: async () => [null, { blocked: [{ identity: "k1", name: "Kim", at: 1 }] }],
      remove: async () => [new Error("locked"), null],
    });
    actor.send(unblock("k1"));
    await actor.settled();
    expect(actor.state.name).toBe("blocksIdle");
    expect(actor.snapshot().context.blocked).toEqual({ k1: "Kim" });
    expect(outputs).toEqual([
      expect.objectContaining({ type: "PERSON_NOT_UNBLOCKED", payload: { name: "Kim" } }),
    ]);
  });
});
