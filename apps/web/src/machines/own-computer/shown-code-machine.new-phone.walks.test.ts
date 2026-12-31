import { CoreError } from "@ekrooh/bare/core";
import { type ComputerCode, NewPhoneError } from "@justus/core";
import { recordRuns } from "@mantaq/inspect/record";
import { afterEach, expect, test, vi } from "vite-plus/test";
import {
  hideCode,
  shownCodeMachine,
  type ShownCodePort,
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

interface ShowingOptions {
  port: ShownCodePort;
}

/** Anders asks Home Mac for a code for his new phone. */
async function showing(options: ShowingOptions = { port }) {
  const actor = make.create(options);
  const end = watchWalk(actor);
  actor.send(showCode.create());
  await actor.settled();
  return { actor, end };
}

test("Anders lost his phone, and a new one shows his albums through Home Mac", async () => {
  const { actor, end } = await showing();
  expect(end()).toEqual({ state: "showingCode", payload: { code: shown }, told: [] });
  actor.send(shownCodeRead.create({ isUsed: true }));
  expect(end()).toEqual({ state: "codeUsed", payload: undefined, told: [] });
});

test("The code for the new phone ran out, and Anders uses a new one", async () => {
  const { actor, end } = await showing();
  actor.send(shownCodeRead.create({ code: shown }));
  actor.send(shownCodeRead.create({}));
  expect(end()).toEqual({ state: "codeRanOut", payload: undefined, told: [] });
  actor.send(showCode.create());
  await actor.settled();
  actor.send(shownCodeRead.create({ isUsed: true }));
  expect(end()).toEqual({ state: "codeUsed", payload: undefined, told: [] });
});

test("Anders's new phone breaks at once, and the code for the next one runs out", async () => {
  const { actor, end } = await showing();
  actor.send(shownCodeRead.create({ isUsed: false }));
  expect(end()).toEqual({ state: "codeRanOut", payload: undefined, told: [] });
});

test("A thief brings in a phone with the stolen Home Mac, and Anders says it isn't his", async () => {
  const { actor, end } = await showing();
  actor.send(shownCodeRead.create({ isUsed: true }));
  actor.send(shownCodeRead.create({ isUsed: false }));
  expect(end()).toEqual({ state: "codeUsed", payload: undefined, told: [] });
});

test("Somebody at Home Mac puts the code for a new phone away, and it works no longer", async () => {
  const { actor, end } = await showing();
  actor.send(hideCode.create());
  expect(end()).toEqual({ state: "noCode", payload: undefined, told: ["endCode"] });
});

test("Home Mac can't make a code for a new phone, and Anders tries again", async () => {
  let tries = 0;
  const refused = new CoreError(NewPhoneError.NOT_OWNED, "refused");
  const { actor, end } = await showing({
    port: {
      showCode() {
        tries += 1;
        return tries === 1 ? Promise.resolve([refused, null]) : port.showCode();
      },
    },
  });
  expect(end()).toEqual({ state: "codeNotMade", payload: undefined, told: [] });
  actor.send(showCode.create());
  await actor.settled();
  expect(end()).toEqual({ state: "showingCode", payload: { code: shown }, told: [] });
});

test("The window of Home Mac opens again while the code for a new phone shows, and shows it", () => {
  const actor = make.create({ port });
  const end = watchWalk(actor);
  actor.send(shownCodeRead.create({ code: shown }));
  expect(end()).toEqual({ state: "showingCode", payload: { code: shown }, told: [] });
});

afterEach(() => {
  vi.useRealTimers();
});

test("Home Mac sleeps while the code for the new phone shows, and the code is over when it wakes up", async () => {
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
