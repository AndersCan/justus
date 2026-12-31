import { VirtualClock } from "@mantaq/core";
import { recordRuns } from "@mantaq/inspect/record";
import { expect, test } from "vite-plus/test";
import { PRESENCE_TICK_MS } from "../utils/presence";
import { GIVEN_UP_HOLDS_MS, givenUpHolds } from "../utils/reach-hint";
import { appShown, membersChanged, presenceClockMachine } from "./presence-clock-machine";

const make = recordRuns(presenceClockMachine);

test("Ben's phone goes off, Ada's clock keeps counting, and Ben comes back", async () => {
  const clock = VirtualClock();
  const actor = make.create({ clock });
  actor.send(membersChanged.create({ someoneNotConnected: true }));
  clock.advance(PRESENCE_TICK_MS * 2);
  await actor.settled();
  expect(actor.snapshot().context.now).toBe(PRESENCE_TICK_MS * 2);
  actor.send(membersChanged.create({ someoneNotConnected: false }));
  expect(actor.state.name).toBe("everyoneConnected");
});

test("Nobody in Trip can be reached, and after a while the give-up holds", async () => {
  const clock = VirtualClock();
  const actor = make.create({ clock });
  actor.send(membersChanged.create({ someoneNotConnected: true, unreachable: true }));
  clock.advance(GIVEN_UP_HOLDS_MS);
  await actor.settled();
  expect(givenUpHolds(actor.snapshot().context)).toBe(true);
});

test("Anna comes back to the app with nobody reachable yet: the give-up holds only after the hold again", async () => {
  const clock = VirtualClock();
  const actor = make.create({ clock });
  actor.send(membersChanged.create({ someoneNotConnected: true, unreachable: true }));
  clock.advance(PRESENCE_TICK_MS);
  actor.send(appShown.create());
  expect(givenUpHolds(actor.snapshot().context)).toBe(false);
  clock.advance(GIVEN_UP_HOLDS_MS);
  await actor.settled();
  expect(givenUpHolds(actor.snapshot().context)).toBe(true);
});
