// @vitest-environment happy-dom
import type { ComputersSummary, EmptyResult, StorageReport } from "@justus/core";
import { render } from "lit-html";
import { afterEach, expect, test, vi } from "vite-plus/test";

const hoisted = vi.hoisted(() => ({
  storage: vi.fn(),
  clearSpace: vi.fn(),
  emptyCache: vi.fn(),
  confirmAction: vi.fn(),
}));
vi.mock("../gateway", () => ({ gateway: hoisted }));
vi.mock("./confirm", () => ({ confirmAction: hoisted.confirmAction }));

import { ownComputersActor } from "../machines/own-computer/own-computers";
import { computersRead } from "../machines/own-computer/own-computers-machine";
import { storage, storageActor } from "../machines/storage/storage";
import { clearedText, storageView } from "./storage";

const trip = {
  folderId: "trip",
  name: "Trip",
  kind: "originals",
  isArchived: false,
  bytes: 7_000_000,
  marks: {
    elsewhere: { count: 2, bytes: 4_000_000 },
    notSeenLately: { count: 1, bytes: 1_000_000 },
    onlyHere: { count: 1, bytes: 2_000_000 },
  },
} as const;
const home = {
  folderId: "home",
  name: "Home",
  kind: "copies",
  isArchived: true,
  bytes: 9_000_000,
} as const;
const report: StorageReport = {
  totalBytes: 20_000_000,
  freeBytes: 3_000_000_000,
  cacheBytes: 0,
  albums: [trip, home],
};

async function shown(answer: StorageReport) {
  hoisted.storage.mockResolvedValue([null, answer]);
  storage.open();
  await storageActor.settled();
  const host = document.createElement("div");
  render(storageView(), host);
  return host;
}

afterEach(() => vi.clearAllMocks());

test("what is only on this phone comes first, and the largest album first", async () => {
  const host = await shown(report);
  const marks = [...host.querySelectorAll("[data-mark]")].map((row) =>
    row.getAttribute("data-mark"),
  );
  expect(marks).toEqual(["onlyHere", "notSeenLately", "elsewhere"]);
  const albums = [...host.querySelectorAll("[data-album]")].map((row) =>
    row.getAttribute("data-album"),
  );
  expect(albums).toEqual(["home", "trip"]);
});

test("only an Originals album has Clear space, and it asks before anything goes", async () => {
  const host = await shown(report);
  hoisted.clearSpace.mockResolvedValue([null, { cleared: 3, freedBytes: 5, kept: [] }]);
  const buttons = host.querySelectorAll("button");
  expect(buttons).toHaveLength(1);
  hoisted.confirmAction.mockResolvedValueOnce(false);
  buttons[0].click();
  await Promise.resolve();
  expect(hoisted.clearSpace).not.toHaveBeenCalled();
  hoisted.confirmAction.mockResolvedValueOnce(true);
  buttons[0].click();
  await vi.waitFor(() => expect(hoisted.clearSpace).toHaveBeenCalledWith({ folderId: "trip" }));
  await storageActor.settled();
});

test("after Clear space the focus is where the result is said, not on a button that is off", async () => {
  const host = await shown(report);
  document.body.append(host);
  hoisted.clearSpace.mockResolvedValue([null, { cleared: 3, freedBytes: 5, kept: [] }]);
  hoisted.confirmAction.mockResolvedValueOnce(true);
  const button = host.querySelector("button");
  button?.focus();
  button?.click();
  await vi.waitFor(() => expect(hoisted.clearSpace).toHaveBeenCalled());
  expect(document.activeElement).toBe(host.querySelector("[data-clearing]"));
  await storageActor.settled();
  expect(document.activeElement?.textContent).toContain("3 photos are off this phone.");
  host.remove();
});

test("while copies are emptied the page says that it is at work", async () => {
  const host = await shown({ ...report, cacheBytes: 5 });
  hoisted.confirmAction.mockResolvedValue(true);
  let finish = (_answer: [null, EmptyResult]) => {};
  hoisted.emptyCache.mockReturnValue(new Promise((resolve) => (finish = resolve)));
  [...host.querySelectorAll("button")]
    .find((button) => button.getAttribute("aria-label")?.startsWith("Clear copies"))
    ?.click();
  await vi.waitFor(() => expect(hoisted.emptyCache).toHaveBeenCalled());
  expect(host.querySelector("[data-clearing]")?.textContent).toContain("Clearing space…");
  finish([null, { freedBytes: 5 }]);
  await storageActor.settled();
  expect(host.querySelector("[data-clearing]")?.textContent).not.toContain("Clearing space…");
});

function owedLines(host: HTMLElement): string[] {
  const lines = [...host.querySelectorAll("p")].map((line) => line.textContent.trim());
  return lines.filter((line) => line.startsWith("Some cleared space"));
}

test("space that is not back yet is told", async () => {
  const host = await shown({ ...report, isSpaceOwed: true });
  expect(owedLines(host)).toEqual(["Some cleared space isn't free yet."]);
});

test.each([
  [{ freedBytes: 4_800_000 }, "4.8 MB is free again."],
  [{ freedBytes: 0, isSpaceOwed: true }, "Some cleared space isn't free yet."],
] satisfies [EmptyResult, string][])("Empty says %o once, as it is", async (result, text) => {
  const owed = "isSpaceOwed" in result ? { isSpaceOwed: result.isSpaceOwed } : {};
  const host = await shown({ ...report, ...owed });
  hoisted.emptyCache.mockResolvedValue([null, result]);
  storage.emptyCache();
  await vi.waitFor(() => expect(storageActor.snapshot().context.ending).toBeDefined());
  await storageActor.settled();
  render(storageView(), host);
  expect(host.querySelector("[data-clearing] [role=status]")?.textContent).toBe(text);
  expect(host.textContent.split(text)).toHaveLength(2);
});

test("a store that is locked says to open Justus again, and nothing can be cleared", async () => {
  const host = await shown({ ...report, isSpaceOwed: true, needsRestart: true });
  expect(host.querySelector("[role=alert]")?.textContent).toContain("open it again");
  expect(owedLines(host)).toEqual([]);
  expect(host.querySelector("button")?.disabled).toBe(true);
});

test("the result says what stayed and why", () => {
  const text = clearedText({
    cleared: 2,
    freedBytes: 4_800_000,
    kept: [
      { why: "nobodyConfirmed", count: 3 },
      { why: "inUse", count: 1 },
    ],
  });
  expect(text).toBe(
    "2 photos are off this phone. 4.8 MB is free again. 3 stayed: no connected phone said it has them. 1 stayed: it was being sent or opened.",
  );
});

const MAC = { identity: "mac", name: "Home Mac", isOnline: false };
const SAVED_ALL = { ...MAC, saves: { photosLeft: 0, albumsLeft: 0 } };
const LOSS = "If you lose this phone, these may be gone.";
const LOSS_WITH_COMPUTER = "Keep this phone until your computer has them.";

function computersAre(summary: Partial<ComputersSummary>): void {
  const all = { isComputer: false, computers: [], ...summary };
  ownComputersActor.send(computersRead.create({ summary: all }));
}

afterEach(() => computersAre({}));

test.each([
  { who: "no computer", summary: {}, on: "this phone", warning: [LOSS] },
  {
    who: "a computer that did not save all yet",
    summary: { computers: [MAC] },
    on: "your phone or computer",
    warning: [LOSS_WITH_COMPUTER],
  },
  {
    // It can have been off since, or have cleared them off.
    who: "a computer that said it saved all",
    summary: { computers: [SAVED_ALL] },
    on: "your phone or computer",
    warning: [LOSS_WITH_COMPUTER],
  },
  {
    who: "the computer itself",
    summary: { isComputer: true, owner: { identity: "a", name: "Ada", isShutOut: false } },
    on: "your phone or computer",
    warning: [],
  },
])("originals nobody else has, with $who", async ({ summary, on, warning }) => {
  const host = await shown(report);
  computersAre(summary);
  await ownComputersActor.settled();
  const row = host.querySelector("[data-mark=onlyHere]")?.textContent ?? "";
  expect(row).toContain(`May be only on ${on}`);
  const said = [LOSS, LOSS_WITH_COMPUTER].filter((each) => row.includes(each));
  expect(said).toEqual(warning);
  expect(host.querySelector("[data-album=trip]")?.textContent).toContain(`1 may be only on ${on}`);
  // What can be cleared is the same for all.
  expect(host.querySelectorAll("button")).toHaveLength(1);
});

test("on a person's computer the page and its question say this computer", async () => {
  computersAre({ isComputer: true, owner: { identity: "a", name: "Ada", isShutOut: false } });
  const host = await shown(report);
  expect(host.textContent).toContain("free on this computer");
  hoisted.confirmAction.mockResolvedValueOnce(false);
  host.querySelector("button")?.click();
  const [question] = hoisted.confirmAction.mock.calls[0] ?? [];
  expect(question.detail).toContain("leave this computer,");
  expect(clearedText({ cleared: 1, freedBytes: 0, kept: [] })).toBe(
    "1 photo is off this computer.",
  );
});
