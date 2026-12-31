import type { Peer, PeersReport } from "@justus/core";
import { VirtualClock } from "@mantaq/core";
import { recordRuns } from "@mantaq/inspect/record";
import { expect, test } from "vite-plus/test";
import type { Reply } from "../actor-utils";
import { COMPUTERS_ID } from "./own-computers";
import { REPORTS_KEPT } from "./peer-speeds";
import {
  appHidden,
  ASK_AGAIN_MS,
  MOST_GAP_MS,
  newestReport,
  openPeer,
  pageLeft,
  pageOpened,
  peersMachine,
  type PeersPort,
  peerTapped,
  sheetClosed,
} from "./peers-machine";

const make = recordRuns(peersMachine);

const ben: Peer = { id: "ben", name: "Ben", albums: ["Trip"], link: { state: "looking" } };

interface ReportOptions {
  peers?: Peer[];
}

function report(now: number, options: ReportOptions = {}): PeersReport {
  const { peers = [] } = options;
  return { now, isOnline: true, known: [], answered: [], peers };
}

function answer(first: PeersReport): Reply<PeersReport> {
  return [undefined, first];
}

const failed: Reply<PeersReport> = [{ message: "the phone is busy" }, undefined];

/** Answers each call in turn, the last answer again once the list ends, and counts the calls. */
function portOf(replies: Reply<PeersReport>[]) {
  const port = {
    asked: 0,
    report: () => {
      const reply = replies[Math.min(port.asked, replies.length - 1)];
      port.asked++;
      return Promise.resolve(reply);
    },
  };
  return port;
}

/** Lets the answers on their way reach the machine. */
function flush(): Promise<void> {
  return new Promise((done) => setTimeout(done, 0));
}

function startPage(port: PeersPort) {
  const clock = VirtualClock();
  return { clock, actor: make.create({ port, clock }) };
}

test("the Peers page opens and shows the first report", async () => {
  const first = report(1_000, { peers: [ben] });
  const port = portOf([answer(first)]);
  const { actor } = startPage(port);
  actor.send(pageOpened.create());
  await flush();
  const { context } = actor.snapshot();
  expect([actor.state.name, newestReport(context), port.asked]).toEqual(["showing", first, 1]);
});

test("the page asks again one second after each answer, never two at once", async () => {
  const port = portOf([answer(report(1_000)), answer(report(2_000))]);
  const { clock, actor } = startPage(port);
  actor.send(pageOpened.create());
  await flush();
  clock.advance(ASK_AGAIN_MS - 1);
  await flush();
  const beforeTheSecond = port.asked;
  clock.advance(1);
  await flush();
  expect([beforeTheSecond, port.asked]).toEqual([1, 2]);
});

test("a question still unanswered is not followed by another one", async () => {
  const port = {
    asked: 0,
    report: () => {
      port.asked++;
      return new Promise<Reply<PeersReport>>(() => {});
    },
  };
  const { clock, actor } = startPage(port);
  actor.send(pageOpened.create());
  await flush();
  clock.advance(10 * ASK_AGAIN_MS);
  await flush();
  expect([actor.state.name, port.asked]).toEqual(["opening", 1]);
});

test("the phone cannot say, so the page waits, then the phone can", async () => {
  const first = report(1_000, { peers: [ben] });
  const port = portOf([failed, answer(first)]);
  const { clock, actor } = startPage(port);
  actor.send(pageOpened.create());
  await flush();
  const waiting = { name: actor.state.name, report: newestReport(actor.snapshot().context) };
  clock.advance(ASK_AGAIN_MS);
  await flush();
  expect([waiting, actor.state.name, newestReport(actor.snapshot().context)]).toEqual([
    { name: "couldNotRead", report: undefined },
    "showing",
    first,
  ]);
});

test("leaving the page stops the asking and forgets what it showed", async () => {
  const port = portOf([answer(report(1_000, { peers: [ben] }))]);
  const { clock, actor } = startPage(port);
  actor.send(pageOpened.create());
  await flush();
  actor.send(pageLeft.create());
  clock.advance(5 * ASK_AGAIN_MS);
  await flush();
  expect([actor.state.name, actor.snapshot().context.reports, port.asked]).toEqual(["away", [], 1]);
});

test("one answer that fails leaves the page and the open sheet as they were", async () => {
  const first = report(1_000, { peers: [ben] });
  const port = portOf([answer(first), failed]);
  const { clock, actor } = startPage(port);
  actor.send(pageOpened.create());
  await flush();
  actor.send(peerTapped.create({ id: ben.id }));
  clock.advance(ASK_AGAIN_MS);
  await flush();
  const { context } = actor.snapshot();
  expect([actor.state.name, newestReport(context), openPeer(context)]).toEqual([
    "couldNotRead",
    first,
    ben,
  ]);
});

test("Ada asks Ben to open Justus in another app, and finds his sheet still open", async () => {
  const later = report(MOST_GAP_MS + 1_001, { peers: [ben] });
  const port = portOf([answer(report(1_000, { peers: [ben] })), answer(later)]);
  const { clock, actor } = startPage(port);
  actor.send(pageOpened.create());
  await flush();
  actor.send(peerTapped.create({ id: ben.id }));
  actor.send(appHidden.create());
  clock.advance(5 * ASK_AGAIN_MS);
  await flush();
  const hidden = { name: actor.state.name, asked: port.asked };
  actor.send(pageOpened.create());
  const back = openPeer(actor.snapshot().context);
  await flush();
  // The old report is gone: over the long gap it would give a wrong speed.
  expect([hidden, back, actor.snapshot().context]).toEqual([
    { name: "outOfSight", asked: 1 },
    ben,
    { reports: [later], openId: ben.id },
  ]);
});

test("tapping a peer opens its sheet, and closing the sheet shuts it", async () => {
  const port = portOf([answer(report(1_000, { peers: [ben] }))]);
  const { actor } = startPage(port);
  actor.send(pageOpened.create());
  await flush();
  actor.send(peerTapped.create({ id: ben.id }));
  const opened = openPeer(actor.snapshot().context);
  actor.send(sheetClosed.create());
  expect([opened, openPeer(actor.snapshot().context)]).toEqual([ben, undefined]);
});

test("the sheet closes when that peer is gone from the report", async () => {
  const port = portOf([answer(report(1_000, { peers: [ben] })), answer(report(2_000))]);
  const { clock, actor } = startPage(port);
  actor.send(pageOpened.create());
  await flush();
  actor.send(peerTapped.create({ id: ben.id }));
  clock.advance(ASK_AGAIN_MS);
  await flush();
  expect([actor.snapshot().context.openId, openPeer(actor.snapshot().context)]).toEqual([
    undefined,
    undefined,
  ]);
});

test("the page keeps at most REPORTS_KEPT reports, the newest last", async () => {
  const answers = Array.from({ length: REPORTS_KEPT + 2 }, (_, turn) => answer(report(turn + 1)));
  const port = portOf(answers);
  const { clock, actor } = startPage(port);
  actor.send(pageOpened.create());
  await Array.from({ length: REPORTS_KEPT + 2 }).reduce<Promise<void>>(async (previous) => {
    await previous;
    await flush();
    clock.advance(ASK_AGAIN_MS);
  }, Promise.resolve());
  const { reports } = actor.snapshot().context;
  expect([reports.length, reports.at(-1)?.now]).toEqual([REPORTS_KEPT, REPORTS_KEPT + 2]);
});

const mine: Peer = {
  id: "mine",
  name: "",
  albums: [],
  isOwnComputer: true,
  link: { state: "connected" },
};
const laptop: Peer = { ...mine, id: "laptop" };

test("the group's sheet stays open across reports while two own computers are there, and closes when one is left", async () => {
  const port = portOf([
    answer(report(1_000, { peers: [mine, laptop] })),
    answer(report(2_000, { peers: [mine, laptop] })),
    answer(report(3_000, { peers: [mine] })),
  ]);
  const { clock, actor } = startPage(port);
  actor.send(pageOpened.create());
  await flush();
  actor.send(peerTapped.create({ id: COMPUTERS_ID }));
  clock.advance(ASK_AGAIN_MS);
  await flush();
  const stays = actor.snapshot().context.openId;
  clock.advance(ASK_AGAIN_MS);
  await flush();
  expect([stays, actor.snapshot().context.openId]).toEqual([COMPUTERS_ID, undefined]);
});

test("a computer's own sheet opens from its id while the computers are grouped", async () => {
  const port = portOf([answer(report(1_000, { peers: [mine, laptop] }))]);
  const { actor } = startPage(port);
  actor.send(pageOpened.create());
  await flush();
  actor.send(peerTapped.create({ id: laptop.id }));
  expect(openPeer(actor.snapshot().context)).toEqual(laptop);
});

test("the open group is the group with its computers", async () => {
  const port = portOf([answer(report(1_000, { peers: [mine, laptop] }))]);
  const { actor } = startPage(port);
  actor.send(pageOpened.create());
  await flush();
  actor.send(peerTapped.create({ id: COMPUTERS_ID }));
  expect(openPeer(actor.snapshot().context)).toEqual({
    id: COMPUTERS_ID,
    name: "",
    albums: [],
    isOwnComputer: true,
    link: { state: "connected" },
    traffic: { received: 0, sent: 0 },
    computers: [mine, laptop],
  });
});
