import { describe, expect, test, vi } from "vite-plus/test";
import type { Flag } from "@justus/core";
import { flagsMachine, reportsOf, type FlagsPort } from "./flags-machine";

vi.mock("../gateway", () => ({
  gateway: {
    flags: vi.fn(async () => [null, { flags: [] }]),
    dismissFlag: vi.fn(async () => [null, { dismissed: true }]),
    remove: vi.fn(async () => [null, { removed: true }]),
    removeMember: vi.fn(async () => [null, { removed: true }]),
  },
}));

type Reply = () => Promise<[unknown, unknown]>;

const flag = (id: string, at = 1, photoId: string | undefined = "p1"): Flag => ({
  id,
  from: { driveKey: "d-ben", name: "Ben" },
  about: { driveKey: "d-kim", name: "Kim", photoId },
  reason: "spam",
  at,
});

async function setup(
  options: {
    flags?: Flag[];
    list?: Reply;
    dismiss?: Reply;
    remove?: Reply;
    removeMember?: Reply;
  } = {},
) {
  const port = {
    flags: vi.fn(
      options.list ?? (async () => [null, { flags: options.flags ?? [] }] as [null, unknown]),
    ),
    dismissFlag: vi.fn(
      options.dismiss ?? (async () => [null, { dismissed: true }] as [null, unknown]),
    ),
    remove: vi.fn(options.remove ?? (async () => [null, { removed: true }] as [null, unknown])),
    removeMember: vi.fn(
      options.removeMember ?? (async () => [null, { removed: true }] as [null, unknown]),
    ),
  };
  const actor = flagsMachine.create({ port: port as unknown as FlagsPort });
  const outputs: unknown[] = [];
  actor.on("output", { fn: (e: unknown) => outputs.push(e) } as never);
  actor.send({ type: "LOAD_FLAGS", payload: { folderId: "f1" } } as never);
  await actor.settled();
  return { actor, port, outputs };
}

const ids = (actor: { snapshot(): Parameters<typeof reportsOf>[0] }) =>
  reportsOf(actor.snapshot()).map((f) => f.id);

describe("flags machine", () => {
  test("load lists the album's reports newest first", async () => {
    const { actor, port } = await setup({ flags: [flag("a", 1), flag("b", 2)] });
    expect(port.flags).toHaveBeenCalledWith("f1");
    expect(actor.state.name).toBe("flagsIdle");
    expect(ids(actor)).toEqual(["b", "a"]);
  });

  test("dismiss removes the report and calls dismissFlag", async () => {
    const { actor, port } = await setup({ flags: [flag("a"), flag("b", 2)] });
    actor.send({ type: "DISMISS_REPORT", payload: { id: "a" } } as never);
    expect(actor.state.name).toBe("handlingFlag");
    await actor.settled();
    expect(port.dismissFlag).toHaveBeenCalledWith({ folderId: "f1", id: "a" });
    expect(actor.state.name).toBe("flagsIdle");
    expect(ids(actor)).toEqual(["b"]);
  });

  test("a report that could not be dismissed stays, and the app is told nothing", async () => {
    const errSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    const { actor, port, outputs } = await setup({
      flags: [flag("a")],
      dismiss: async () => [new Error("down"), null],
    });
    actor.send({ type: "DISMISS_REPORT", payload: { id: "a" } } as never);
    await actor.settled();
    expect(port.remove).not.toHaveBeenCalled();
    expect(port.removeMember).not.toHaveBeenCalled();
    expect(ids(actor)).toEqual(["a"]);
    expect(outputs).toEqual([]);
    errSpy.mockRestore();
  });

  test("act removePhoto removes the photo, then dismisses the report", async () => {
    const { actor, port, outputs } = await setup({ flags: [flag("a", 1, "p9")] });
    actor.send({ type: "ACT_ON_REPORT", payload: { id: "a", action: "removePhoto" } } as never);
    await actor.settled();
    expect(port.remove).toHaveBeenCalledWith("p9", "f1");
    expect(port.removeMember).not.toHaveBeenCalled();
    expect(outputs).toEqual([]);
    expect(port.dismissFlag).toHaveBeenCalledWith({ folderId: "f1", id: "a" });
    expect(ids(actor)).toEqual([]);
  });

  test("act removeMember removes the person, then dismisses the report", async () => {
    const { actor, port, outputs } = await setup({ flags: [flag("a", 1, undefined)] });
    actor.send({ type: "ACT_ON_REPORT", payload: { id: "a", action: "removeMember" } } as never);
    await actor.settled();
    expect(port.removeMember).toHaveBeenCalledWith("f1", "d-kim");
    expect(port.dismissFlag).toHaveBeenCalledWith({ folderId: "f1", id: "a" });
    expect(ids(actor)).toEqual([]);
    expect(outputs).toEqual([
      expect.objectContaining({
        type: "REPORTED_PERSON_REMOVED",
        payload: { folderId: "f1", memberKey: "d-kim", name: "Kim" },
      }),
    ]);
  });

  test("a person removed is told of even when the report could not be dismissed", async () => {
    const errSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    const { actor, outputs } = await setup({
      flags: [flag("a", 1, undefined)],
      dismiss: async () => [new Error("down"), null],
    });
    actor.send({ type: "ACT_ON_REPORT", payload: { id: "a", action: "removeMember" } } as never);
    await actor.settled();
    expect(outputs).toEqual([
      expect.objectContaining({
        type: "REPORTED_PERSON_REMOVED",
        payload: { folderId: "f1", memberKey: "d-kim", name: "Kim" },
      }),
    ]);
    errSpy.mockRestore();
  });

  test("a failed action emits FLAG_ACTION_FAILED and keeps the list", async () => {
    const errSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    const { actor, port, outputs } = await setup({
      flags: [flag("a")],
      remove: async () => [Object.assign(new Error("locked"), { code: "too-soon" }), null] as never,
    });
    actor.send({ type: "ACT_ON_REPORT", payload: { id: "a", action: "removePhoto" } } as never);
    await actor.settled();
    expect(port.dismissFlag).not.toHaveBeenCalled();
    expect(actor.state.name).toBe("flagsIdle");
    expect(ids(actor)).toEqual(["a"]);
    expect(outputs).toEqual([
      expect.objectContaining({
        type: "FLAG_ACTION_FAILED",
        payload: { message: "locked", code: "too-soon", photoId: flag("a").about.photoId },
      }),
    ]);
    errSpy.mockRestore();
  });

  test("openSheet and closeSheet toggle sheetOpen", async () => {
    const { actor } = await setup({ flags: [flag("a")] });
    expect(actor.snapshot().context.sheetOpen).toBe(false);
    actor.send({ type: "OPEN_REPORTS" } as never);
    expect(actor.snapshot().context.sheetOpen).toBe(true);
    actor.send({ type: "CLOSE_REPORTS" } as never);
    expect(actor.snapshot().context.sheetOpen).toBe(false);
  });

  describe("while a report is being handled", () => {
    const dismiss = { type: "DISMISS_REPORT", payload: { id: "a" } } as never;
    const removePhoto = {
      type: "ACT_ON_REPORT",
      payload: { id: "a", action: "removePhoto" },
    } as never;

    test.each([
      ["dismissed", dismiss],
      ["acted on", removePhoto],
    ])(
      "the sheet closes at once while a report is %s, and the report still goes",
      async (_, handle) => {
        const { actor, port } = await setup({ flags: [flag("a")] });
        actor.send({ type: "OPEN_REPORTS" } as never);
        actor.send(handle);
        actor.send({ type: "CLOSE_REPORTS" } as never);
        expect(actor.snapshot().context.sheetOpen).toBe(false);
        await actor.settled();
        expect(port.dismissFlag).toHaveBeenCalledWith({ folderId: "f1", id: "a" });
        expect(actor.snapshot().context.sheetOpen).toBe(false);
        expect(ids(actor)).toEqual([]);
      },
    );

    test("an action that fails after the sheet closed is still told", async () => {
      const errSpy = vi.spyOn(console, "error").mockImplementation(() => {});
      const { actor, outputs } = await setup({
        flags: [flag("a")],
        remove: async () => [new Error("locked"), null],
      });
      actor.send({ type: "OPEN_REPORTS" } as never);
      actor.send(removePhoto);
      actor.send({ type: "CLOSE_REPORTS" } as never);
      await actor.settled();
      expect(actor.snapshot().context.sheetOpen).toBe(false);
      expect(outputs).toEqual([expect.objectContaining({ type: "FLAG_ACTION_FAILED" })]);
      expect(ids(actor)).toEqual(["a"]);
      errSpy.mockRestore();
    });

    test.each([
      ["dismissed", dismiss],
      ["acted on", removePhoto],
    ])("a report that arrives while another is %s is read afterwards", async (_, handle) => {
      const { actor, port } = await setup({ flags: [flag("a")] });
      port.flags.mockClear();
      port.flags.mockImplementation(async () => [null, { flags: [flag("b")] }]);
      actor.send(handle);
      actor.send({ type: "REFRESH_FLAGS" } as never);
      expect(port.flags).not.toHaveBeenCalled();
      await actor.settled();
      expect(port.dismissFlag).toHaveBeenCalledWith({ folderId: "f1", id: "a" });
      expect(port.flags).toHaveBeenCalledTimes(1);
      expect(ids(actor)).toEqual(["b"]);
    });
  });

  describe("another album opened while the machine works", () => {
    function load(folderId: string) {
      return { type: "LOAD_FLAGS", payload: { folderId } } as never;
    }

    /** Album f1 holds report "a", album f2 holds report "b". */
    async function twoAlbums(options: Parameters<typeof setup>[0] = {}) {
      const made = await setup({ flags: [flag("a")], ...options });
      made.port.flags.mockImplementation((async (folderId: string) => [
        null,
        { flags: folderId === "f2" ? [flag("b")] : [flag("a")] },
      ]) as never);
      return made;
    }

    test("while reports load: its own reports are read, and the first album's are dropped", async () => {
      const { actor, port } = await twoAlbums();
      let release: (reply: [unknown, unknown]) => void = () => {};
      port.flags.mockImplementationOnce(() => new Promise((resolve) => (release = resolve)));
      actor.send({ type: "REFRESH_FLAGS" } as never);
      actor.send(load("f2"));
      release([null, { flags: [flag("a")] }]);
      await actor.settled();
      expect(port.flags).toHaveBeenLastCalledWith("f2");
      expect(ids(actor)).toEqual(["b"]);
    });

    test("the same album asked for again while it loads is read once", async () => {
      const { actor, port } = await twoAlbums();
      port.flags.mockClear();
      actor.send({ type: "REFRESH_FLAGS" } as never);
      actor.send(load("f1"));
      await actor.settled();
      expect(port.flags).toHaveBeenCalledTimes(1);
      expect(ids(actor)).toEqual(["a"]);
    });

    test("while a report is dismissed: its reports are read once the dismiss is through", async () => {
      const { actor, port } = await twoAlbums();
      actor.send({ type: "DISMISS_REPORT", payload: { id: "a" } } as never);
      actor.send(load("f2"));
      expect(ids(actor)).toEqual([]);
      await actor.settled();
      expect(port.dismissFlag).toHaveBeenCalledWith({ folderId: "f1", id: "a" });
      expect(ids(actor)).toEqual(["b"]);
    });

    test("while an action runs: the report is still dismissed, then its reports are read", async () => {
      const { actor, port } = await twoAlbums();
      actor.send({ type: "ACT_ON_REPORT", payload: { id: "a", action: "removePhoto" } } as never);
      actor.send(load("f2"));
      await actor.settled();
      expect(port.remove).toHaveBeenCalledWith("p1", "f1");
      expect(port.dismissFlag).toHaveBeenCalledWith({ folderId: "f1", id: "a" });
      expect(ids(actor)).toEqual(["b"]);
    });

    test("while an action fails: the failure is told, then its reports are read", async () => {
      const errSpy = vi.spyOn(console, "error").mockImplementation(() => {});
      const { actor, outputs } = await twoAlbums({
        remove: async () => [new Error("locked"), null] as never,
      });
      actor.send({ type: "ACT_ON_REPORT", payload: { id: "a", action: "removePhoto" } } as never);
      actor.send(load("f2"));
      await actor.settled();
      expect(outputs).toHaveLength(1);
      expect(ids(actor)).toEqual(["b"]);
      errSpy.mockRestore();
    });
  });
});
