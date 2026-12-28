import { CoreError } from "@ekrooh/bare/core";
import type { ComputerCode } from "@justus/core";
import { recordRuns } from "@mantaq/inspect/record";
import { afterEach, expect, test, vi } from "vite-plus/test";
import {
  computerCodeMachine,
  type ComputerCodePort,
  hideCode,
  ownStandRead,
  showCode,
} from "./computer-code-machine";
import { watchWalk } from "../walk-end";

const make = recordRuns(computerCodeMachine);
const code: ComputerCode = {
  secret: "c0".repeat(32),
  computer: "0c".repeat(32),
  name: "Home Mac",
};
const shown = { ...code, endsAt: 1 };
const owner = { identity: "0a".repeat(32), name: "Anders", isShutOut: false };
const port: ComputerCodePort = {
  showCode: () => Promise.resolve([null, { isComputer: true, computers: [], code: shown }]),
};

/** Somebody at Home Mac asks for its code. */
async function showing() {
  const actor = make.create({ port });
  const end = watchWalk(actor);
  actor.send(showCode.create());
  await actor.settled();
  return { actor, end };
}

test("Anders adds Home Mac with its code, and it starts saving all his albums", async () => {
  const { actor, end } = await showing();
  expect(end().payload).toEqual({ code: shown });
  actor.send(ownStandRead.create({ owner }));
  expect(end()).toEqual({ state: "belongsToPerson", payload: { owner }, told: [] });
});

test("The code on Home Mac ran out, and Anders uses a new one", async () => {
  const { actor, end } = await showing();
  actor.send(ownStandRead.create({ code: shown }));
  actor.send(ownStandRead.create({}));
  expect(actor.state.name).toBe("codeRanOut");
  actor.send(showCode.create());
  await actor.settled();
  actor.send(ownStandRead.create({ owner }));
  expect(end().state).toBe("belongsToPerson");
});

test("Home Mac is stolen, and Anders shuts it out from his phone", async () => {
  const { actor, end } = await showing();
  actor.send(ownStandRead.create({ owner }));
  const shutOut = { ...owner, isShutOut: true };
  actor.send(ownStandRead.create({ owner: shutOut }));
  expect(end()).toEqual({ state: "shutOutByPerson", payload: { owner: shutOut }, told: [] });
});

test("Anders starts Home Mac over after he shut it out, and it shows a new code once it opened again", async () => {
  const actor = make.create({ port });
  const shutOut = { ...owner, isShutOut: true };
  actor.send(ownStandRead.create({ owner: shutOut }));
  actor.send(ownStandRead.create({ owner: { ...shutOut, willStartOver: true } }));
  expect(actor.state.name).toBe("waitingToReopen");
  actor.send(ownStandRead.create({}));
  actor.send(showCode.create());
  await actor.settled();
  expect(actor.state.name).toBe("showingCode");
});

test("Somebody asks to start Home Mac over by mistake, and keeps everything", () => {
  const actor = make.create({ port });
  actor.send(ownStandRead.create({ owner: { ...owner, willStartOver: true } }));
  expect(actor.state.name).toBe("waitingToReopen");
  actor.send(ownStandRead.create({ owner }));
  expect(actor.state.name).toBe("belongsToPerson");
});

test("Somebody at Home Mac puts the code away, and it works no longer", async () => {
  const { actor, end } = await showing();
  actor.send(hideCode.create());
  expect(end()).toEqual({ state: "noComputerCode", payload: undefined, told: ["endCode"] });
});

test("The window opens again while the code shows, and shows it", () => {
  const actor = make.create({ port });
  actor.send(ownStandRead.create({ code: shown }));
  expect(actor.state.name).toBe("showingCode");
});

test("Home Mac belongs to Anders already when somebody asks for a code", async () => {
  const owned: ComputerCodePort = {
    showCode: () => Promise.resolve([null, { isComputer: true, computers: [], owner }]),
  };
  const actor = make.create({ port: owned });
  actor.send(showCode.create());
  await actor.settled();
  expect(actor.state.name).toBe("belongsToPerson");
});

test("No code can be made, and the next try finds that Home Mac is Anders's", async () => {
  const refused = new CoreError("justus.computers/is-owned", "owned");
  const actor = make.create({ port: { showCode: () => Promise.resolve([refused, null]) } });
  actor.send(showCode.create());
  await actor.settled();
  expect(actor.state.name).toBe("codeNotMade");
  actor.send(ownStandRead.create({ owner }));
  expect(actor.state.name).toBe("belongsToPerson");
});

afterEach(() => {
  vi.useRealTimers();
});

test("Home Mac sleeps while the code shows, and the code is over when it wakes up", async () => {
  vi.useFakeTimers({ now: 0, toFake: ["setInterval", "clearInterval", "Date"] });
  const actor = make.create({ port });
  const endsAt = Date.now() + 15 * 60_000;
  actor.send(ownStandRead.create({ code: { ...code, endsAt } }));
  await vi.advanceTimersByTimeAsync(10_000);
  expect(actor.state.name).toBe("showingCode");
  // Timers stand still while it sleeps, the clock does not.
  vi.setSystemTime(endsAt);
  await vi.advanceTimersByTimeAsync(10_000);
  expect(actor.state.name).toBe("codeRanOut");
});
