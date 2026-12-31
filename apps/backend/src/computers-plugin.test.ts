import type { ComputersSummary } from "@justus/core";
import { ComputerError } from "@justus/core";
import { describe, expect, test } from "vite-plus/test";
import { createComputersPlugin } from "./computers-plugin";
import type { ComputerCodes, ComputerRefusal } from "./devices/computer-code";

const MAC = "a".repeat(64);
const SECRET = "b".repeat(64);
const SUMMARY: ComputersSummary = {
  isComputer: false,
  computers: [{ identity: MAC, name: "Home Mac", isOnline: true }],
};

interface FakeOptions {
  refusal?: ComputerRefusal;
}

/** Computer codes that note what they are asked, and answer everything with `refusal`. */ const DELETED =
  { id: "beach", album: "Summer house", isVideo: false, endsAt: 1_000 };

function fakeCodes(options: FakeOptions = {}) {
  const asked: unknown[] = [];
  function answer(what: unknown) {
    asked.push(what);
    return options.refusal;
  }
  const codes: ComputerCodes = {
    start() {},
    followPhone: async () => {},
    read: () => SUMMARY,
    showCode: () => answer("showCode"),
    hideCode: () => void asked.push("hideCode"),
    add: (code) => answer({ add: code }),
    stopAdding: () => void asked.push("stopAdding"),
    rename: (computer) => Promise.resolve(answer({ rename: computer })),
    shutOut: (computer) => Promise.resolve(answer({ shutOut: computer })),
    startOver: (choice) => answer({ startOver: choice }),
    devicesChanged() {},
    personNamed() {},
    keepMeeting: () => true,
    presenceChanged() {},
    hear: () => Promise.resolve(),
    close() {},
  };
  const plugin = createComputersPlugin({
    computers: () => Promise.resolve(codes),
    activity: () => Promise.resolve(undefined),
    deletedPhotos: () => Promise.resolve({ photos: [DELETED] }),
    saveDeleted: (ids) => {
      asked.push({ saveDeleted: ids ?? "all" });
      return Promise.resolve([null, { saved: ids?.length ?? 1, failed: 0 }]);
    },
  });
  function invoke(event: string, args: Record<string, unknown> = {}) {
    const adapter = plugin.runtimes.bare;
    if (!adapter?.invoke) throw new Error("no invoke adapter");
    return adapter.invoke(`computers.${event}`, args, {
      runtime: "bare",
      payload: new Uint8Array(),
    });
  }
  return { asked, invoke };
}

describe("justus.computers plugin", () => {
  test("every call answers with the computers as they are now", async () => {
    const { asked, invoke } = fakeCodes();
    const calls: [string, Record<string, unknown>][] = [
      ["read", {}],
      ["showCode", {}],
      ["hideCode", {}],
      ["add", { secret: SECRET, computer: MAC, name: "Mac" }],
      ["stopAdding", {}],
      ["rename", { identity: MAC, name: "Attic" }],
      ["shutOut", { identity: MAC }],
      ["startOver", { isWanted: true }],
    ];
    const answers = await Promise.all(calls.map(([event, args]) => invoke(event, args)));
    expect(answers).toEqual(calls.map(() => [null, SUMMARY]));
    expect(asked).toEqual([
      "showCode",
      "hideCode",
      { add: { secret: SECRET, computer: MAC, name: "Mac" } },
      "stopAdding",
      { rename: { identity: MAC, name: "Attic" } },
      { shutOut: { identity: MAC } },
      { startOver: { isWanted: true } },
    ]);
  });

  test("the deleted photos are listed, and saved by their ids", async () => {
    const { asked, invoke } = fakeCodes();
    expect(await invoke("deletedPhotos")).toEqual([null, { photos: [DELETED] }]);
    expect(await invoke("saveDeleted", { ids: ["beach", 7] })).toMatchObject([null, { saved: 1 }]);
    expect(await invoke("saveDeleted", { ids: "beach" })).toMatchObject([null, { saved: 0 }]);
    expect(await invoke("saveDeleted")).toMatchObject([null, { saved: 1 }]);
    expect(asked).toEqual([
      { saveDeleted: ["beach"] },
      { saveDeleted: [] },
      { saveDeleted: "all" },
    ]);
  });

  test("a code is read in either case, and a long name is cut", async () => {
    const { asked, invoke } = fakeCodes();
    const code = {
      secret: SECRET.toUpperCase(),
      computer: MAC.toUpperCase(),
      name: "x".repeat(99),
    };
    await invoke("add", code);
    expect(asked).toEqual([{ add: { secret: SECRET, computer: MAC, name: "x".repeat(40) } }]);
  });

  test.each([
    { secret: "short", computer: MAC, name: "Mac" },
    { secret: SECRET, computer: undefined, name: "Mac" },
  ])("what is not the code of a computer is refused: %j", async (code) => {
    const { asked, invoke } = fakeCodes();
    expect(await invoke("add", code)).toMatchObject([{ code: ComputerError.INVALID_CODE }, null]);
    expect(asked).toEqual([]);
  });

  test.each([
    ["owned", "showCode", ComputerError.IS_OWNED],
    ["notFound", "rename", ComputerError.NOT_FOUND],
    ["notSaved", "shutOut", ComputerError.WRITE_FAILED],
  ] as const)("%s says so", async (refusal, event, expected) => {
    const { invoke } = fakeCodes({ refusal });
    const answer = await invoke(event, { identity: MAC, name: "Attic" });
    expect(answer).toMatchObject([{ code: expected }, null]);
  });
});
