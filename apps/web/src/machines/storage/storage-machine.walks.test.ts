import type { StorageReport } from "@justus/core";
import { recordRuns } from "@mantaq/inspect/record";
import { expect, test } from "vite-plus/test";
import {
  clearAsked,
  emptyAsked,
  pageOpened,
  progressed,
  storageMachine,
  type StoragePort,
} from "./storage-machine";

const make = recordRuns(storageMachine);

const report: StorageReport = { totalBytes: 9, freeBytes: 5, cacheBytes: 3, albums: [] };
const goesWell: StoragePort = {
  read: () => Promise.resolve(report),
  clear: () => Promise.resolve({ cleared: 2, freedBytes: 4, kept: [] }),
  emptyCache: () => Promise.resolve({ freedBytes: 3 }),
};

async function opened(change: Partial<StoragePort> = {}) {
  const actor = make.create({ port: { ...goesWell, ...change } });
  actor.send(pageOpened.create());
  await actor.settled();
  return actor;
}

test("Ada opens Storage and clears two photos of Trip", async () => {
  const actor = await opened();
  actor.send(clearAsked.create({ folderId: "trip" }));
  actor.send(progressed.create({ folderId: "trip", done: 1, total: 2 }));
  expect(actor.snapshot().context.progress).toEqual({ folderId: "trip", done: 1, total: 2 });
  await actor.settled();
  expect(actor.state.name).toBe("showingStorage");
  expect(actor.snapshot().context).toMatchObject({
    report,
    ending: { kind: "cleared", result: { cleared: 2 } },
  });
});

test("Ada's clearing fails, and the page says so", async () => {
  const actor = await opened({ clear: () => Promise.reject(new Error("locked")) });
  actor.send(clearAsked.create({ folderId: "trip" }));
  await actor.settled();
  expect(actor.state.name).toBe("showingStorage");
  expect(actor.snapshot().context.ending).toEqual({ kind: "notCleared" });
});

test("Ada empties the JPEGs of originals", async () => {
  const actor = await opened();
  actor.send(emptyAsked.create());
  await actor.settled();
  expect(actor.snapshot().context.ending).toEqual({ kind: "emptied", freedBytes: 3 });
});

test("Ada reloads while photos are cleared, and the page follows it to the end", async () => {
  const underWay = { ...report, clearing: { folderId: "trip", done: 1, total: 3 } };
  const answers = [underWay, report];
  const actor = await opened({ read: () => Promise.resolve(answers.shift() ?? report) });
  expect(actor.state.name).toBe("followingClear");
  actor.send(progressed.create({ folderId: "trip", done: 2, total: 3 }));
  expect(actor.state.name).toBe("followingClear");
  actor.send(progressed.create({ folderId: "trip", done: 3, total: 3 }));
  await actor.settled();
  expect(actor.state.name).toBe("showingStorage");
});

test("Ada's phone cannot count, and Retry counts again", async () => {
  let isBroken = true;
  const actor = await opened({
    read: () => (isBroken ? Promise.reject(new Error("locked")) : Promise.resolve(report)),
  });
  expect(actor.state.name).toBe("couldNotReadStorage");
  isBroken = false;
  actor.send(pageOpened.create());
  await actor.settled();
  expect(actor.state.name).toBe("showingStorage");
});
