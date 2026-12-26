import { VirtualClock } from "@mantaq/core";
import { recordRuns } from "@mantaq/inspect/record";
import { expect, test } from "vite-plus/test";
import { ARRIVING_EXPIRY_MS, downloadSpeedMachine, shownSpeed } from "./download-speed-machine";

const make = recordRuns(downloadSpeedMachine);

const speed = { folderId: "trip", bytesPerSecond: 2_000_000, from: ["ben"], isLocal: true };

test("photos start arriving, the line shows the speed, they stop and the line goes away", async () => {
  const clock = VirtualClock();
  const actor = make.create({ clock });
  actor.send({ type: "SPEED_SEEN", payload: { speed: { ...speed, isDone: false } } });
  const arriving = { state: actor.state.name, shown: shownSpeed(actor.snapshot()) };
  clock.advance(ARRIVING_EXPIRY_MS);
  await actor.settled();
  const stopped = { state: actor.state.name, shown: shownSpeed(actor.snapshot()) };
  expect([arriving, stopped]).toEqual([
    { state: "photosArriving", shown: { ...speed, isDone: false } },
    { state: "nothingArriving", shown: undefined },
  ]);
});
