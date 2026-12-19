import { recordRuns } from "@mantaq/inspect/record";
import { expect, test } from "vite-plus/test";
import { flagsMachine, reportsOf } from "./flags-machine";

const make = recordRuns(flagsMachine);

const flag = (id: string, at: number, photoId: string | undefined) => ({
  id,
  from: { driveKey: "d-ben", name: "Ben" },
  about: { driveKey: "d-kim", name: "Kim", photoId },
  reason: "spam",
  at,
});

const port = (overrides: Record<string, unknown> = {}) => ({
  flags: async () =>
    [null, { flags: [flag("r1", 1, "p1"), flag("r2", 2, undefined)] }] as [null, unknown],
  dismissFlag: async () => [null, { dismissed: true }] as [null, unknown],
  remove: async () => [null, { removed: true }] as [null, unknown],
  removeMember: async () => [null, { removed: true }] as [null, unknown],
  ...overrides,
});

const start = (overrides: Record<string, unknown> = {}) => {
  const actor = make.create({ port: port(overrides) as never });
  return actor;
};

test("Admin opens reports and dismisses one", async () => {
  const actor = start();
  actor.send({ type: "LOAD_FLAGS", payload: { folderId: "album" } } as never);
  await actor.settled();
  actor.send({ type: "OPEN_REPORTS" } as never);
  expect(actor.snapshot().context.sheetOpen).toBe(true);
  actor.send({ type: "DISMISS_REPORT", payload: { id: "r1" } } as never);
  await actor.settled();
  expect(actor.state.name).toBe("flagsIdle");
  expect(reportsOf(actor.snapshot()).map((f) => f.id)).toEqual(["r2"]);
});

test("Admin removes a reported photo", async () => {
  const actor = start();
  actor.send({ type: "LOAD_FLAGS", payload: { folderId: "album" } } as never);
  await actor.settled();
  actor.send({ type: "ACT_ON_REPORT", payload: { id: "r1", action: "removePhoto" } } as never);
  await actor.settled();
  expect(actor.state.name).toBe("flagsIdle");
  expect(reportsOf(actor.snapshot()).map((f) => f.id)).toEqual(["r2"]);
});

test("Removing fails and the report stays", async () => {
  const actor = start({ remove: async () => [new Error("locked"), null] as never });
  actor.send({ type: "LOAD_FLAGS", payload: { folderId: "album" } } as never);
  await actor.settled();
  actor.send({ type: "ACT_ON_REPORT", payload: { id: "r1", action: "removePhoto" } } as never);
  await actor.settled();
  expect(actor.state.name).toBe("flagsIdle");
  expect(reportsOf(actor.snapshot()).map((f) => f.id)).toEqual(["r2", "r1"]);
});
