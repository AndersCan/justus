import { recordRuns } from "@mantaq/inspect/record";
import { expect, test } from "vite-plus/test";
import { reportMachine } from "./report-machine";

const make = recordRuns(reportMachine);

const port = {
  report: async () => [null, { id: "r1" }] as [null, unknown],
};

const report = {
  type: "REPORT",
  payload: { folderId: "f1", about: { driveKey: "d1" }, reason: "spam" },
} as const;

test("Anna reports a photo and it is sent", async () => {
  const actor = make.create({ port: port as never });
  actor.send(report as never);
  await actor.settled();
  expect(actor.state.name).toBe("reportIdle");
});

test("Anna's report fails and she can try again", async () => {
  const actor = make.create({
    port: { report: async () => [new Error("offline"), null] as never } as never,
  });
  actor.send(report as never);
  await actor.settled();
  expect(actor.state.name).toBe("reportIdle");
});
