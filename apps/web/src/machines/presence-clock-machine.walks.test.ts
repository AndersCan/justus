import { VirtualClock } from "@mantaq/core";
import { recordRuns } from "@mantaq/inspect/record";
import { expect, test } from "vite-plus/test";
import { PRESENCE_TICK_MS } from "../utils/presence";
import { REACH_HINT_AFTER_MS, reachHintOf } from "../utils/reach-hint";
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

test("Nobody in Trip can be reached, and after a while Anna sees the WiFi hint", async () => {
  const clock = VirtualClock();
  const actor = make.create({ clock });
  actor.send(membersChanged.create({ someoneNotConnected: true, unreachable: "Nils" }));
  clock.advance(REACH_HINT_AFTER_MS);
  await actor.settled();
  expect(reachHintOf(actor.snapshot().context)).toMatch(/Can't reach Nils/);
});

test("Anna comes back to the app with nobody reachable yet: connecting again first, then the WiFi hint", async () => {
  const clock = VirtualClock();
  const actor = make.create({ clock });
  actor.send(membersChanged.create({ someoneNotConnected: true, unreachable: "Nils" }));
  clock.advance(REACH_HINT_AFTER_MS);
  actor.send(appShown.create());
  expect(reachHintOf(actor.snapshot().context)).toBeNull();
  clock.advance(REACH_HINT_AFTER_MS);
  await actor.settled();
  expect(reachHintOf(actor.snapshot().context)).toMatch(/Can't reach Nils/);
});
