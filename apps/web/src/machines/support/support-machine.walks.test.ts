import type { Peer, PeersReport } from "@justus/core";
import { recordRuns } from "@mantaq/inspect/record";
import { expect, test } from "vite-plus/test";
import type { Reply } from "../actor-utils";
import { supportClosed, supportMachine, supportOpened } from "./support-machine";

const make = recordRuns(supportMachine);

const ben: Peer = { id: "ben", name: "Ben", albums: ["Trip"], link: { state: "looking" } };
const first: PeersReport = { now: 1_000, isOnline: true, known: [], answered: [], peers: [ben] };

function answer(report: PeersReport): Reply<PeersReport> {
  return [undefined, report];
}

const failed: Reply<PeersReport> = [{ message: "the phone is busy" }, undefined];

/** Answers each call with what `ask` gives, and counts the calls. */
function portOf(ask: () => Promise<Reply<PeersReport>>) {
  const port = {
    asked: 0,
    report: () => {
      port.asked++;
      return ask();
    },
  };
  return port;
}

/** Lets the answers on their way reach the machine. */
function flush(): Promise<void> {
  return new Promise((done) => setTimeout(done, 0));
}

test("opening the sheet asks the phone once, and waits for the answer", async () => {
  const port = portOf(() => new Promise(() => {}));
  const actor = make.create({ port });
  actor.send(supportOpened.create({ at: 1_000 }));
  await flush();
  expect([actor.state.name, port.asked]).toEqual(["reading", 1]);
});

test("an answer makes the report ready, with the peers in it", async () => {
  const port = portOf(() => Promise.resolve(answer(first)));
  const actor = make.create({ port });
  actor.send(supportOpened.create({ at: 1_000 }));
  await flush();
  expect([actor.state.name, actor.snapshot().context.peers]).toEqual(["showingReport", first]);
});

test("an error reply makes the report ready without peers", async () => {
  const port = portOf(() => Promise.resolve(failed));
  const actor = make.create({ port });
  actor.send(supportOpened.create({ at: 1_000 }));
  await flush();
  expect([actor.state.name, actor.snapshot().context.peers]).toEqual(["showingReport", undefined]);
});

test("a rejection makes the report ready without peers", async () => {
  const port = portOf(() => Promise.reject(new Error("no link to the phone")));
  const actor = make.create({ port });
  actor.send(supportOpened.create({ at: 1_000 }));
  await flush();
  expect([actor.state.name, actor.snapshot().context.peers]).toEqual(["showingReport", undefined]);
});

test("the peer the sheet is about and the time it opened are kept with the report", async () => {
  const port = portOf(() => Promise.resolve(answer(first)));
  const actor = make.create({ port });
  actor.send(supportOpened.create({ aboutId: ben.id, at: 1_000 }));
  await flush();
  expect(actor.snapshot().context).toEqual({ aboutId: ben.id, at: 1_000, peers: first });
});

test("closing while reading shuts the sheet, and a late answer changes nothing", async () => {
  let answerLate: (reply: Reply<PeersReport>) => void = () => {};
  const port = portOf(() => new Promise((done) => (answerLate = done)));
  const actor = make.create({ port });
  actor.send(supportOpened.create({ at: 1_000 }));
  await flush();
  actor.send(supportClosed.create());
  answerLate(answer(first));
  await flush();
  expect([actor.state.name, actor.snapshot().context.peers]).toEqual(["closed", undefined]);
});

test("closing and opening again starts without the old report", async () => {
  const port = portOf(() => Promise.resolve(answer(first)));
  const actor = make.create({ port });
  actor.send(supportOpened.create({ at: 1_000 }));
  await flush();
  actor.send(supportClosed.create());
  actor.send(supportOpened.create({ at: 2_000 }));
  const again = [actor.state.name, actor.snapshot().context.peers];
  await flush();
  expect([again, actor.state.name, actor.snapshot().context.peers, port.asked]).toEqual([
    ["reading", undefined],
    "showingReport",
    first,
    2,
  ]);
});
