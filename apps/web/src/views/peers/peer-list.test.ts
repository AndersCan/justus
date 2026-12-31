// @vitest-environment happy-dom
import { render } from "lit-html";
import { expect, test } from "vite-plus/test";
import type { Peer, PeersReport } from "@justus/core";
import { initialsOf } from "../../utils/avatar";
import type { FieldOptions } from "./field";
import { peerList } from "./peer-list";
import { statusWords } from "./peer-words";
import { reachOf } from "./where-it-broke";

interface ReportOptions {
  peers: Peer[];
  isOnline: boolean;
}

interface RowOptions {
  host: HTMLElement;
  peerId: string;
}

interface FindOptions {
  root: ParentNode;
  selector: string;
}

function peerOf(peerId: string, overrides: Partial<Peer>): Peer {
  return { id: peerId, name: "", albums: [], link: { state: "connected" }, ...overrides };
}

function reportOf(options: ReportOptions): PeersReport {
  return { now: 0, isOnline: options.isOnline, known: [], answered: [], peers: options.peers };
}

function ignoreOpen(): void {}

function fieldOf(overrides: Partial<FieldOptions>): FieldOptions {
  return { friends: {}, speeds: new Map(), open: ignoreOpen, ...overrides };
}

function renderList(report: PeersReport, options: FieldOptions): HTMLDivElement {
  const host = document.createElement("div");
  render(peerList(report, options), host);
  return host;
}

function findIn(options: FindOptions): HTMLElement {
  const found = options.root.querySelector<HTMLElement>(options.selector);
  if (found === null) throw new Error(`no element for ${options.selector}`);
  return found;
}

/** The row of one peer, by its `data-peer`. */
function rowOf(options: RowOptions): HTMLElement {
  return findIn({ root: options.host, selector: `li[data-peer="${options.peerId}"]` });
}

/** The class names of each element matching the selector. */
function classesOf(options: FindOptions): string[][] {
  return [...options.root.querySelectorAll<HTMLElement>(options.selector)].map((found) => [
    ...found.classList,
  ]);
}

/** The text of each element matching the selector. */
function textsOf(options: FindOptions): string[] {
  return [...options.root.querySelectorAll<HTMLElement>(options.selector)].map(
    (found) => found.textContent ?? "",
  );
}

test("there is one row for each peer, in the order of the report while all are reached alike", () => {
  const report = reportOf({
    peers: [peerOf("b", {}), peerOf("a", {}), peerOf("c", {})],
    isOnline: true,
  });
  const host = renderList(report, fieldOf({}));
  const order = [...host.querySelectorAll("ul > li")].map((row) => row.getAttribute("data-peer"));
  expect({ list: classesOf({ root: host, selector: "ul" }), order }).toEqual({
    list: [["mt-6", "space-y-3"]],
    order: ["b", "a", "c"],
  });
});

test("who is not reached comes first, and who is connected last", () => {
  const report = reportOf({
    peers: [
      peerOf("connected", {}),
      peerOf("trying", { link: { state: "trying" } }),
      peerOf("stuck", { link: { state: "stuck", trouble: "noAnswer" } }),
      peerOf("looking", { link: { state: "looking" } }),
      peerOf("stuck too", { link: { state: "stuck", trouble: "blocked" } }),
    ],
    isOnline: true,
  });
  const rows = [...renderList(report, fieldOf({})).querySelectorAll("li")];
  expect(rows.map((row) => row.dataset.peer)).toEqual([
    "stuck",
    "stuck too",
    "trying",
    "looking",
    "connected",
  ]);
});

test("the row is a button over the whole row, at least 44px high", () => {
  const host = renderList(reportOf({ peers: [peerOf("p1", {})], isOnline: true }), fieldOf({}));
  expect(classesOf({ root: rowOf({ host, peerId: "p1" }), selector: "button" })).toEqual([
    [
      "ui-card",
      "ui-focus",
      "flex",
      "min-h-11",
      "w-full",
      "items-center",
      "gap-3",
      "p-4",
      "text-left",
      "text-fg",
    ],
  ]);
});

test("a click on the row's button calls open with the peer's id", () => {
  const opened: string[] = [];
  function open(peerId: string): void {
    opened.push(peerId);
  }
  const host = renderList(
    reportOf({ peers: [peerOf("p1", {})], isOnline: true }),
    fieldOf({ open }),
  );
  findIn({ root: rowOf({ host, peerId: "p1" }), selector: "button" }).click();
  expect(opened).toEqual(["p1"]);
});

test("the badge shows the initials of the name from peerName, the saved friend name first", () => {
  const report = reportOf({ peers: [peerOf("p1", { name: "Someone Else" })], isOnline: true });
  const host = renderList(report, fieldOf({ friends: { p1: "Ada Lovelace" } }));
  expect(
    textsOf({ root: rowOf({ host, peerId: "p1" }), selector: "[class*='ui-avatar']" }),
  ).toEqual([initialsOf("Ada Lovelace")]);
});

test("the name line says the saved friend name, else what the peer calls themselves", () => {
  const report = reportOf({
    peers: [peerOf("p1", { name: "Someone Else" }), peerOf("p2", { name: "Grace" })],
    isOnline: true,
  });
  const host = renderList(report, fieldOf({ friends: { p1: "Ada Lovelace" } }));
  expect({
    friend: textsOf({ root: rowOf({ host, peerId: "p1" }), selector: ".text-lg" }),
    stranger: textsOf({ root: rowOf({ host, peerId: "p2" }), selector: ".text-lg" }),
  }).toEqual({ friend: ["Ada Lovelace"], stranger: ["Grace"] });
});

test("the status line says statusWords of the reach and the peer's speed", () => {
  const link = { state: "connected" as const };
  const speed = { received: 2_000_000, sent: 0 };
  const host = renderList(
    reportOf({ peers: [peerOf("p1", { link })], isOnline: true }),
    fieldOf({ speeds: new Map([["p1", speed]]) }),
  );
  expect(textsOf({ root: rowOf({ host, peerId: "p1" }), selector: ".text-sm" })).toEqual([
    statusWords(reachOf(link, { isOnline: true }), { speed }),
  ]);
});

test("the status is red with a trouble that is not being retried", () => {
  const link = { state: "stuck" as const, trouble: "noAnswer" as const };
  const host = renderList(
    reportOf({ peers: [peerOf("p1", { link })], isOnline: true }),
    fieldOf({}),
  );
  expect(classesOf({ root: rowOf({ host, peerId: "p1" }), selector: ".text-sm" })).toEqual([
    ["block", "text-sm", "text-danger-fg"],
  ]);
});

test("the status is not red while this phone has no internet, which is nothing of theirs", () => {
  const link = { state: "stuck" as const, trouble: "noAnswer" as const };
  const host = renderList(
    reportOf({ peers: [peerOf("p1", { link })], isOnline: false }),
    fieldOf({}),
  );
  expect(classesOf({ root: rowOf({ host, peerId: "p1" }), selector: ".text-sm" })).toEqual([
    ["block", "text-sm", "text-muted"],
  ]);
});

test("the status is text-muted while a try is being retried", () => {
  const link = { state: "trying" as const, trouble: "noAnswer" as const };
  const host = renderList(
    reportOf({ peers: [peerOf("p1", { link })], isOnline: true }),
    fieldOf({}),
  );
  expect(classesOf({ root: rowOf({ host, peerId: "p1" }), selector: ".text-sm" })).toEqual([
    ["block", "text-sm", "text-muted"],
  ]);
});

test("the status is text-muted when connected", () => {
  const host = renderList(reportOf({ peers: [peerOf("p1", {})], isOnline: true }), fieldOf({}));
  expect(classesOf({ root: rowOf({ host, peerId: "p1" }), selector: ".text-sm" })).toEqual([
    ["block", "text-sm", "text-muted"],
  ]);
});

test("the album names are joined with comma and space, on a line of their own, cut by CSS", () => {
  const report = reportOf({
    peers: [peerOf("p1", { albums: ["Trip", "Family"] })],
    isOnline: true,
  });
  const host = renderList(report, fieldOf({}));
  const row = rowOf({ host, peerId: "p1" });
  expect({
    texts: textsOf({ root: row, selector: ".truncate.text-xs" }),
    classes: classesOf({ root: row, selector: ".truncate.text-xs" }),
  }).toEqual({
    texts: ["Trip, Family"],
    classes: [["block", "truncate", "text-xs", "text-muted"]],
  });
});

test("without albums there is no album line", () => {
  const host = renderList(reportOf({ peers: [peerOf("p1", {})], isOnline: true }), fieldOf({}));
  expect(classesOf({ root: rowOf({ host, peerId: "p1" }), selector: ".text-xs" })).toEqual([]);
});

test("a chevron, hidden from screen readers, marks the row as one that opens something", () => {
  const host = renderList(reportOf({ peers: [peerOf("p1", {})], isOnline: true }), fieldOf({}));
  const row = rowOf({ host, peerId: "p1" });
  expect({
    texts: textsOf({ root: row, selector: ".text-muted[aria-hidden='true']" }),
    classes: classesOf({ root: row, selector: ".text-muted[aria-hidden='true']" }),
  }).toEqual({ texts: ["›"], classes: [["shrink-0", "text-muted"]] });
});

test("the row carries data-peer with the peer's id", () => {
  const host = renderList(reportOf({ peers: [peerOf("p1", {})], isOnline: true }), fieldOf({}));
  expect(rowOf({ host, peerId: "p1" }).getAttribute("data-peer")).toEqual("p1");
});
