// @vitest-environment happy-dom
import { render } from "lit-html";
import { expect, test } from "vite-plus/test";
import type { Peer, PeersReport } from "@justus/core";
import { copy } from "../../copy/copy";
import { COMPUTERS_ID, groupComputers } from "../../machines/peers/own-computers";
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
    list: [["ui-card", "mt-4", "divide-y", "divide-line", "overflow-hidden"]],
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
      "ui-focus",
      "flex",
      "min-h-11",
      "w-full",
      "items-center",
      "gap-[12px]",
      "px-[12px]",
      "py-2",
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
    friend: textsOf({ root: rowOf({ host, peerId: "p1" }), selector: ".font-medium" }),
    stranger: textsOf({ root: rowOf({ host, peerId: "p2" }), selector: ".font-medium" }),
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
    ["text-sm", "text-danger-fg"],
  ]);
});

test("the status is not red while this phone has no internet, which is nothing of theirs", () => {
  const link = { state: "stuck" as const, trouble: "noAnswer" as const };
  const host = renderList(
    reportOf({ peers: [peerOf("p1", { link })], isOnline: false }),
    fieldOf({}),
  );
  expect(classesOf({ root: rowOf({ host, peerId: "p1" }), selector: ".text-sm" })).toEqual([
    ["text-sm", "text-muted"],
  ]);
});

test("the status is text-muted while a try is being retried", () => {
  const link = { state: "trying" as const, trouble: "noAnswer" as const };
  const host = renderList(
    reportOf({ peers: [peerOf("p1", { link })], isOnline: true }),
    fieldOf({}),
  );
  expect(classesOf({ root: rowOf({ host, peerId: "p1" }), selector: ".text-sm" })).toEqual([
    ["text-sm", "text-muted"],
  ]);
});

test("the status is text-muted when connected", () => {
  const host = renderList(reportOf({ peers: [peerOf("p1", {})], isOnline: true }), fieldOf({}));
  expect(classesOf({ root: rowOf({ host, peerId: "p1" }), selector: ".text-sm" })).toEqual([
    ["text-sm", "text-muted"],
  ]);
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

interface ComputerOfOptions {
  name: string;
  state: Peer["link"];
}

/** A computer of this person, as the report holds it. */
function computerOf(id: string, options: ComputerOfOptions): Peer {
  return { id, name: options.name, albums: [], link: options.state, isOwnComputer: true };
}

test("three own computers are one row, which says how many are connected", () => {
  const computers = [
    computerOf("m1", { name: "Mac", state: { state: "connected" } }),
    computerOf("m2", { name: "Laptop", state: { state: "stuck", trouble: "noAnswer" } }),
    computerOf("m3", { name: "Desk", state: { state: "looking" } }),
  ];
  const host = renderList(
    reportOf({ peers: groupComputers(computers), isOnline: true }),
    fieldOf({}),
  );
  expect(host.querySelectorAll("li[data-peer]")).toHaveLength(1);
  expect(textsOf({ root: rowOf({ host, peerId: COMPUTERS_ID }), selector: ".text-sm" })).toEqual([
    copy("peers.connected_of", { count: 1, total: 3 }),
  ]);
  expect(host.querySelectorAll("[data-computers-badge]")).toHaveLength(1);
});

test("the group says the usual words when all its computers are connected", () => {
  const computers = [
    computerOf("m1", { name: "Mac", state: { state: "connected" } }),
    computerOf("m2", { name: "Laptop", state: { state: "connected" } }),
  ];
  const speed = { received: 2_000_000, sent: 0 };
  const host = renderList(
    reportOf({ peers: groupComputers(computers), isOnline: true }),
    fieldOf({ speeds: new Map([[COMPUTERS_ID, speed]]) }),
  );
  expect(textsOf({ root: rowOf({ host, peerId: COMPUTERS_ID }), selector: ".text-sm" })).toEqual([
    copy("peers.getting", { speed: "2.0" }),
  ]);
});

test("tapping the group's row opens COMPUTERS_ID", () => {
  const opened: string[] = [];
  const computers = [
    computerOf("m1", { name: "Mac", state: { state: "connected" } }),
    computerOf("m2", { name: "Laptop", state: { state: "connected" } }),
  ];
  const host = renderList(
    reportOf({ peers: groupComputers(computers), isOnline: true }),
    fieldOf({ open: (id) => opened.push(id) }),
  );
  findIn({ root: rowOf({ host, peerId: COMPUTERS_ID }), selector: "button" }).click();
  expect(opened).toEqual([COMPUTERS_ID]);
});

test("a single own computer is a row like a peer, with its own id", () => {
  const host = renderList(
    reportOf({
      peers: groupComputers([computerOf("m1", { name: "Mac", state: { state: "connected" } })]),
      isOnline: true,
    }),
    fieldOf({}),
  );
  expect(host.querySelectorAll("li[data-peer]")).toHaveLength(1);
  expect(textsOf({ root: rowOf({ host, peerId: "m1" }), selector: ".font-medium" })).toEqual([
    "Mac",
  ]);
});
