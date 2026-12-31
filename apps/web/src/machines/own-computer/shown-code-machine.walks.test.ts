import { CoreError } from "@ekrooh/bare/core";
import type { ComputerCode } from "@justus/core";
import { recordRuns } from "@mantaq/inspect/record";
import { afterEach, expect, test, vi } from "vite-plus/test";
import {
  albumsCame,
  shownCodeMachine,
  type ShownCodePort,
  hideCode,
  shownCodeRead,
  showCode,
} from "./shown-code-machine";
import { watchWalk } from "../walk-end";

const make = recordRuns(shownCodeMachine);
const code: ComputerCode = {
  secret: "c0".repeat(32),
  computer: "0c".repeat(32),
  name: "Home Mac",
};
const shown = { ...code, endsAt: 1 };
const port: ShownCodePort = {
  showCode: () => Promise.resolve([null, { code: shown }]),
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
  const found = { ...shown, isFound: true as const };
  actor.send(shownCodeRead.create({ code: found }));
  expect(end()).toEqual({ state: "phoneFound", payload: { code: found }, told: [] });
  actor.send(shownCodeRead.create({ isUsed: true }));
  expect(actor.state.name).toBe("codeUsed");
  actor.send(albumsCame.create());
  expect(end()).toEqual({ state: "noCode", payload: undefined, told: [] });
});

test("The code on Home Mac ran out, and Anders uses a new one", async () => {
  const { actor, end } = await showing();
  actor.send(shownCodeRead.create({ code: shown }));
  actor.send(shownCodeRead.create({}));
  expect(actor.state.name).toBe("codeRanOut");
  actor.send(showCode.create());
  await actor.settled();
  actor.send(shownCodeRead.create({ isUsed: true }));
  expect(end().state).toBe("codeUsed");
});

test("Anders starts Home Mac over after he shut it out, and it shows a new code once it opened again", async () => {
  const { actor, end } = await showing();
  actor.send(shownCodeRead.create({ code: shown }));
  expect(end()).toEqual({ state: "showingCode", payload: { code: shown }, told: [] });
});

test("The phone came with the code and went away before it added Home Mac, and the code shows again", async () => {
  const { actor, end } = await showing();
  actor.send(shownCodeRead.create({ code: { ...shown, isFound: true } }));
  actor.send(shownCodeRead.create({ code: shown }));
  expect(end()).toEqual({ state: "showingCode", payload: { code: shown }, told: [] });
  actor.send(shownCodeRead.create({ code: { ...shown, isFound: true } }));
  actor.send(shownCodeRead.create({}));
  expect(actor.state.name).toBe("codeRanOut");
});

test("Somebody at Home Mac puts the code away, and it works no longer", async () => {
  const { actor, end } = await showing();
  actor.send(hideCode.create());
  expect(end()).toEqual({ state: "noCode", payload: undefined, told: ["endCode"] });
});

test("The window opens again while the code shows, and shows it", () => {
  const actor = make.create({ port });
  actor.send(shownCodeRead.create({ code: shown }));
  expect(actor.state.name).toBe("showingCode");
});

test("Home Mac belongs to Anders already when somebody asks for a code, and it makes none", async () => {
  const actor = make.create({ port: { showCode: () => Promise.resolve([undefined, {}]) } });
  actor.send(showCode.create());
  await actor.settled();
  expect(actor.state.name).toBe("codeNotMade");
});

test("No code can be made, and nothing that is read meanwhile changes that", async () => {
  const refused = new CoreError("justus.computers/is-owned", "owned");
  const actor = make.create({ port: { showCode: () => Promise.resolve([refused, null]) } });
  actor.send(showCode.create());
  actor.send(shownCodeRead.create({ code: shown }));
  expect(actor.state.name).toBe("makingCode");
  await actor.settled();
  actor.send(shownCodeRead.create({ isUsed: true }));
  expect(actor.state.name).toBe("codeNotMade");
});

afterEach(() => {
  vi.useRealTimers();
});

test("Home Mac sleeps while the code shows, and the code is over when it wakes up", async () => {
  vi.useFakeTimers({ now: 0, toFake: ["setInterval", "clearInterval", "Date"] });
  const actor = make.create({ port });
  const endsAt = Date.now() + 15 * 60_000;
  actor.send(shownCodeRead.create({ code: { ...code, endsAt } }));
  await vi.advanceTimersByTimeAsync(10_000);
  expect(actor.state.name).toBe("showingCode");
  // Timers stand still while it sleeps, the clock does not.
  vi.setSystemTime(endsAt);
  await vi.advanceTimersByTimeAsync(10_000);
  expect(actor.state.name).toBe("codeRanOut");
});
