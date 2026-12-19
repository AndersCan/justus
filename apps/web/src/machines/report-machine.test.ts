import { describe, expect, test, vi } from "vite-plus/test";
import { reportMachine, type ReportInput, type ReportPort } from "./report-machine";

vi.mock("../gateway", () => ({
  gateway: {
    report: vi.fn(async () => [null, { id: "r1" }]),
  },
}));

type Reply = () => Promise<[unknown, unknown]>;

const input: ReportInput = {
  folderId: "f1",
  about: { driveKey: "d1", photoId: "p1" },
  reason: "spam",
};

const send = (payload: ReportInput = input) => ({ type: "REPORT", payload }) as never;

async function setup(options: { report?: Reply } = {}) {
  const port = {
    report: vi.fn(options.report ?? (async () => [null, { id: "r1" }] as [null, unknown])),
  };
  const actor = reportMachine.create({ port: port as unknown as ReportPort });
  const outputs: unknown[] = [];
  actor.on("output", { fn: (e: unknown) => outputs.push(e) } as never);
  await actor.settled();
  return { actor, port, outputs };
}

describe("report machine", () => {
  test("starts idle", async () => {
    const { actor, port } = await setup();
    expect(actor.state.name).toBe("reportIdle");
    expect(port.report).not.toHaveBeenCalled();
  });

  test("a report is sent and the app is told it went through", async () => {
    const { actor, port, outputs } = await setup();
    actor.send(send());
    expect(actor.state.name).toBe("sending");
    await actor.settled();
    expect(port.report).toHaveBeenCalledWith(input);
    expect(actor.state.name).toBe("reportIdle");
    expect(outputs).toEqual([expect.objectContaining({ type: "REPORTED" })]);
  });

  test("a note is passed on with the report", async () => {
    const { actor, port } = await setup();
    const withNote = { ...input, note: "Not a photo of anyone I know" };
    actor.send(send(withNote));
    await actor.settled();
    expect(port.report).toHaveBeenCalledWith(withNote);
  });

  test("a failed report returns to idle and tells the app", async () => {
    const { actor, outputs } = await setup({ report: async () => [new Error("offline"), null] });
    actor.send(send());
    await actor.settled();
    expect(actor.state.name).toBe("reportIdle");
    expect(outputs).toEqual([
      expect.objectContaining({ type: "REPORT_FAILED", payload: { message: "offline" } }),
    ]);
  });
});
