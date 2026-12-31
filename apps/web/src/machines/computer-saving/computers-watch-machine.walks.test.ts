import { CoreError } from "@ekrooh/bare/core";
import { VirtualClock } from "@mantaq/core";
import { recordRuns } from "@mantaq/inspect/record";
import { expect, test } from "vite-plus/test";
import {
  ASK_AGAIN_MS,
  computersWatchMachine,
  type ComputersWatchPort,
  pageHidden,
  pageShown,
  sendingSpeed,
} from "./computers-watch-machine";

const make = recordRuns(computersWatchMachine);
const HOME_MAC = "0c".repeat(32);

/** Lets the answers on their way reach the machine. */
function flush(): Promise<void> {
  return new Promise((done) => setTimeout(done, 0));
}

test("Anders watches his computers page while his phone sends to Home Mac, and leaves it", async () => {
  const clock = VirtualClock();
  let sentBytes = 0;
  const port: ComputersWatchPort = {
    read() {
      sentBytes += 5_000_000;
      return Promise.resolve([undefined, [{ identity: HOME_MAC, sentBytes }]]);
    },
  };
  const actor = make.create({ port, clock });
  actor.send(pageShown.create());
  await flush();
  expect(sendingSpeed(actor.snapshot().context, { identity: HOME_MAC })).toBeUndefined();
  clock.advance(ASK_AGAIN_MS);
  await flush();
  expect(sendingSpeed(actor.snapshot().context, { identity: HOME_MAC })).toBe(5_000_000);
  actor.send(pageHidden.create());
  expect(actor.snapshot().context.reports).toEqual([]);
  clock.advance(ASK_AGAIN_MS * 3);
  await flush();
  expect([actor.state.name, sentBytes]).toEqual(["away", 10_000_000]);
});

test("Justus does not answer once, and is asked again", async () => {
  const clock = VirtualClock();
  let asked = 0;
  const port: ComputersWatchPort = {
    read() {
      asked += 1;
      if (asked === 1) return Promise.resolve([new CoreError("TIMEOUT", "late"), undefined]);
      return Promise.resolve([undefined, []]);
    },
  };
  const actor = make.create({ port, clock });
  actor.send(pageShown.create());
  await flush();
  expect(actor.snapshot().context.reports).toEqual([]);
  clock.advance(ASK_AGAIN_MS);
  await flush();
  expect([asked, actor.snapshot().context.reports.length]).toEqual([2, 1]);
});
