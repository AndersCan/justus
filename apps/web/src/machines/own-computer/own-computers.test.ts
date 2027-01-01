// @vitest-environment happy-dom
import type { ComputersSummary, OwnComputer } from "@justus/core";
import { beforeEach, describe, expect, test, vi } from "vite-plus/test";

let summary: ComputersSummary = { isComputer: false, computers: [] };

vi.mock("../../gateway", () => ({
  gateway: {
    lock: { confirm: () => Promise.resolve([null, { available: false, confirmed: false }]) },
    computers: { read: () => Promise.resolve([null, summary]) },
    friends: {
      words: (identity: string) => {
        const head = identity.slice(0, 2);
        const theirs = `id of ${head}`;
        return Promise.resolve([undefined, { words: { theirs, yours: "" } }]);
      },
      ownWords: () => Promise.resolve([undefined, { words: "own words" }]),
    },
  },
}));

const { isOwnComputerOnline, onOwnComputersRead, readOwnComputers } =
  await import("./own-computers");

const MAC: OwnComputer = { identity: "0c".repeat(32), name: "Mac", isOnline: true };
const PERSON = { identity: "0a".repeat(32), name: "Anders", isShutOut: false };

function phoneWith(computers: OwnComputer[]): ComputersSummary {
  return { isComputer: false, computers };
}

describe("whether one of this person's computers is connected", () => {
  beforeEach(() => {
    summary = phoneWith([]);
  });

  test("a phone counts its computer when that computer is connected", async () => {
    summary = phoneWith([MAC]);
    await readOwnComputers();
    expect(isOwnComputerOnline()).toBe(true);
  });

  test("a phone does not count a computer that is not connected", async () => {
    summary = phoneWith([{ ...MAC, isOnline: false }]);
    await readOwnComputers();
    expect(isOwnComputerOnline()).toBe(false);
  });

  test("a computer does not count its own entry, which the backend lists as online", async () => {
    summary = { isComputer: true, owner: PERSON, computers: [MAC] };
    await readOwnComputers();
    expect(isOwnComputerOnline()).toBe(false);
  });

  test("each reading of the computers reaches the listeners until one is removed", async () => {
    const heard: boolean[] = [];
    const stop = onOwnComputersRead(() => heard.push(isOwnComputerOnline()));
    summary = phoneWith([MAC]);
    await readOwnComputers();
    stop();
    summary = phoneWith([]);
    await readOwnComputers();
    expect(heard).toEqual([true]);
  });
});
