import { VirtualClock } from "@mantaq/core";
import { recordRuns } from "@mantaq/inspect/record";
import { onOutput } from "@mantaq/sugar";
import { expect, test } from "vite-plus/test";
import {
  foundOn,
  isKidModeOn,
  kidModeMachine,
  type KidModePort,
  pauseAfter,
  type PhoneUnlock,
  slidToTheEnd,
  turnOffTapped,
  turnOnTapped,
} from "./kid-mode-machine";

const make = recordRuns(kidModeMachine);

interface PhoneOptions {
  answers?: PhoneUnlock[];
  isSaved?: boolean;
}

/** A phone that answers each unlock in turn and counts how often it was asked. */
function phone(options: PhoneOptions) {
  const { answers = [], isSaved = true } = options;
  const asked = { times: 0 };
  const port: KidModePort = {
    saveOn: async () => (isSaved ? [undefined, {}] : [new Error("disk full"), undefined]),
    askPhone: async () => {
      asked.times += 1;
      return answers.shift() ?? "notUnlocked";
    },
  };
  return { asked, port };
}

test("Maya turns on Kid mode and later off with her fingerprint", async () => {
  const { port } = phone({ answers: ["unlocked"] });
  const actor = make.create({ clock: VirtualClock(), port });
  const outputs: string[] = [];
  onOutput(actor, (output) => outputs.push(output.type));
  actor.send(turnOnTapped.create());
  expect(isKidModeOn(actor.snapshot())).toBe(false);
  await actor.settled();
  expect(actor.snapshot().path[0]).toBe("kidModeOn");
  actor.send(turnOffTapped.create());
  await actor.settled();
  expect(actor.snapshot().path[0]).toBe("kidModeOff");
  expect(outputs).toEqual(["KID_MODE_TURNED_OFF"]);
});

test("A child keeps tapping the switch: one unlock at a time, and each closed one makes the wait longer", async () => {
  const clock = VirtualClock();
  const { asked, port } = phone({});
  const actor = make.create({ clock, port });
  actor.send(foundOn.create());
  actor.send(turnOffTapped.create());
  actor.send(turnOffTapped.create());
  actor.send(turnOffTapped.create());
  await actor.settled();
  expect(asked.times).toBe(1);
  expect(actor.snapshot().path[0]).toBe("pausingBeforeNextTry");
  actor.send(turnOffTapped.create());
  clock.advance(pauseAfter(1));
  expect(actor.snapshot().path[0]).toBe("kidModeOn");
  actor.send(turnOffTapped.create());
  await actor.settled();
  expect(asked.times).toBe(2);
  clock.advance(pauseAfter(1));
  expect(actor.snapshot().path[0]).toBe("pausingBeforeNextTry");
  expect(isKidModeOn(actor.snapshot())).toBe(true);
  clock.advance(pauseAfter(2) - pauseAfter(1));
  expect(actor.snapshot().path[0]).toBe("kidModeOn");
});

test("Maya's phone has no screen lock, so she holds the handle and slides it to the end", async () => {
  const { port } = phone({ answers: ["noScreenLock"] });
  const actor = make.create({ clock: VirtualClock(), port });
  actor.send(foundOn.create());
  actor.send(slidToTheEnd.create());
  expect(actor.snapshot().path[0]).toBe("kidModeOn");
  actor.send(turnOffTapped.create());
  await actor.settled();
  expect(actor.snapshot().path[0]).toBe("showingSlideToTurnOff");
  expect(isKidModeOn(actor.snapshot())).toBe(true);
  actor.send(slidToTheEnd.create());
  expect(actor.snapshot().path[0]).toBe("kidModeOff");
});

test("The phone cannot keep the choice, so Kid mode stays off and Maya is told", async () => {
  const { port } = phone({ isSaved: false });
  const actor = make.create({ clock: VirtualClock(), port });
  const outputs: string[] = [];
  onOutput(actor, (output) => outputs.push(output.type));
  actor.send(turnOnTapped.create());
  await actor.settled();
  expect(actor.snapshot().path[0]).toBe("kidModeOff");
  expect(outputs).toEqual(["KID_MODE_NOT_TURNED_ON"]);
});

test("Justus started before the phone's choices were read, and Kid mode still goes on", () => {
  const actor = make.create({ clock: VirtualClock() });
  actor.send(foundOn.create());
  expect(actor.snapshot().path[0]).toBe("kidModeOn");
});

test("the wait doubles from five seconds to a minute at most", () => {
  expect([1, 2, 3, 4, 5, 9].map(pauseAfter)).toEqual([
    5_000, 10_000, 20_000, 40_000, 60_000, 60_000,
  ]);
});

test("Kid mode that was on when Justus closed is on from the first screen", () => {
  const actor = kidModeMachine.create({ clock: VirtualClock(), isOnAtStart: true });
  expect(isKidModeOn(actor.snapshot())).toBe(true);
});
