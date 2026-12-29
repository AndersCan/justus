import { CoreError, ErrorCode } from "@ekrooh/bare/core";
import { type AddingState, type ComputerCode, ComputerError } from "@justus/core";
import { VirtualClock } from "@mantaq/core";
import { recordRuns } from "@mantaq/inspect/record";
import { expect, test } from "vite-plus/test";
import {
  addComputerMachine,
  type AddComputerPort,
  addingRead,
  agreeToComputer,
  closeAddComputer,
  computerCodeRead,
  noComputerCodeRead,
  openAddComputer,
  REACH_COMPUTER_MS,
  refusedAfterClose,
  stopAddingComputer,
} from "./add-computer-machine";
import { watchWalk } from "../walk-end";

const make = recordRuns(addComputerMachine);
const code: ComputerCode = {
  secret: "c0".repeat(32),
  computer: "0c".repeat(32),
  name: "Home Mac",
};
const newCode: ComputerCode = { ...code, secret: "c1".repeat(32) };

/** The backend took the code and looks for the computer; the computer answers later. */
const port: AddComputerPort = {
  add: (asked) => {
    return Promise.resolve([null, { isComputer: false, computers: [], ...stands(asked) }]);
  },
  askPhone: () => Promise.resolve("unlocked"),
};

function stands(asked: ComputerCode, state: AddingState = "reaching") {
  return { adding: { ...asked, state } };
}

function portThatRefuses(why: string): AddComputerPort {
  return { ...port, add: () => Promise.resolve([new CoreError(why, "refused"), null]) };
}

interface AgreedOptions {
  port: AddComputerPort;
}

/** Anders scans the code on Home Mac and agrees. */
async function agreed(options: AgreedOptions = { port }) {
  const clock = VirtualClock();
  const actor = make.create({ clock, port: options.port });
  const end = watchWalk(actor);
  actor.send(openAddComputer.create());
  actor.send(computerCodeRead.create({ code }));
  actor.send(agreeToComputer.create());
  await actor.settled();
  return { actor, clock, end };
}

test("Anders adds Home Mac with its code, and it starts saving all his albums", async () => {
  const { actor, end } = await agreed();
  actor.send(addingRead.create(stands(code, "added")));
  expect(end()).toEqual({ state: "computerIsAdded", payload: undefined, told: [] });
  actor.send(closeAddComputer.create());
  expect(end()).toMatchObject({ state: "noAddComputerSheet", told: ["forgetAdding"] });
});

test("The code on Home Mac ran out, and Anders uses a new one", async () => {
  const { actor, end } = await agreed();
  actor.send(addingRead.create(stands(code, "tooOld")));
  expect(end().payload).toEqual({ why: "tooOld" });
  actor.send(computerCodeRead.create({ code: newCode }));
  actor.send(agreeToComputer.create());
  await actor.settled();
  actor.send(addingRead.create(stands(newCode, "added")));
  expect(end()).toEqual({ state: "computerIsAdded", payload: undefined, told: [] });
});

test("Somebody else used the code on Home Mac first", async () => {
  const { actor, end } = await agreed();
  actor.send(addingRead.create(stands(code, "used")));
  expect(end()).toEqual({ state: "computerNotAdded", payload: { why: "used" }, told: [] });
});

test("Home Mac doesn't answer within 30 seconds, and its late answer still counts", async () => {
  const { actor, clock, end } = await agreed();
  clock.advance(REACH_COMPUTER_MS);
  expect(actor.state.name).toBe("computerNotReached");
  actor.send(addingRead.create(stands(code, "added")));
  expect(end().state).toBe("computerIsAdded");
});

test("Anders closes the sheet while his phone looks for Home Mac, and its yes still shows", async () => {
  const { actor, end } = await agreed();
  actor.send(closeAddComputer.create());
  actor.send(openAddComputer.create());
  expect(actor.state.name).toBe("reachingComputer");
  actor.send(closeAddComputer.create());
  actor.send(addingRead.create(stands(code, "added")));
  expect(end()).toEqual({ state: "computerIsAdded", payload: undefined, told: [] });
});

test("A late no about the first code doesn't stop the second one", async () => {
  const { actor } = await agreed();
  actor.send(computerCodeRead.create({ code: newCode }));
  actor.send(agreeToComputer.create());
  await actor.settled();
  actor.send(addingRead.create(stands(code, "tooOld")));
  expect(actor.state.name).toBe("reachingComputer");
});

test("Anders stops looking for Home Mac, in the sheet or in the list", async () => {
  const { actor, end } = await agreed();
  actor.send(stopAddingComputer.create());
  expect(actor.state.name).toBe("noAddComputerSheet");
  actor.send(stopAddingComputer.create());
  expect(end().told).toEqual(["forgetAdding", "forgetAdding"]);
});

test("Somebody sends Anders the link of their computer, and he doesn't add it", () => {
  const actor = make.create({ clock: VirtualClock(), port });
  const end = watchWalk(actor);
  actor.send(computerCodeRead.create({ code }));
  expect(actor.state.name).toBe("confirmingComputer");
  actor.send(closeAddComputer.create());
  expect(end()).toEqual({ state: "noAddComputerSheet", payload: undefined, told: [] });
});

test("Anders pastes an invite link where the link of a computer goes", () => {
  const actor = make.create({ clock: VirtualClock(), port });
  actor.send(openAddComputer.create());
  actor.send(noComputerCodeRead.create());
  expect(actor.state.name).toBe("linkIsNoComputer");
});

test("Home Mac answers while Anders's app is closed or another code is on screen", () => {
  const actor = make.create({ clock: VirtualClock(), port });
  actor.send(openAddComputer.create());
  actor.send(addingRead.create(stands(code, "full")));
  expect(actor.state.name).toBe("enteringComputerCode");
  actor.send(closeAddComputer.create());
  expect(actor.snapshot().payload).toEqual({ why: "full" });
});

test.each([
  [ComputerError.IS_OWNED, "owned"],
  [ComputerError.WRITE_FAILED, "failed"],
])("The code isn't taken: %s", async (refusal, why) => {
  const { end } = await agreed({ port: portThatRefuses(refusal) });
  expect(end()).toEqual({ state: "computerNotAdded", payload: { why }, told: [] });
});

test("The backend doesn't answer, and the sheet offers to try again", async () => {
  const { end } = await agreed({
    port: { ...port, add: () => Promise.reject(new Error("no answer")) },
  });
  expect(end().payload).toEqual({ why: "failed" });
});

test("The backend is too slow to say that it looks for Home Mac, and Home Mac is added all the same", async () => {
  const { actor, end } = await agreed({ port: portThatRefuses(ErrorCode.TIMEOUT) });
  expect(end()).toEqual({ state: "computerNotReached", payload: undefined, told: [] });
  actor.send(addingRead.create(stands(code, "added")));
  expect(end()).toEqual({ state: "computerIsAdded", payload: undefined, told: [] });
});

test("Anders opens a second computer's link, and the sheet asks about that one", () => {
  const actor = make.create({ clock: VirtualClock(), port });
  const drawn: unknown[] = [];
  actor.send(computerCodeRead.create({ code }));
  actor.on("change", { fn: ({ context }) => drawn.push(context.asked) });
  actor.send(computerCodeRead.create({ code: newCode }));
  expect(drawn.at(-1)).toEqual(newCode);
});

test("Anders agrees but doesn't unlock his phone, and Home Mac isn't added", async () => {
  const added: ComputerCode[] = [];
  const { end } = await agreed({
    port: {
      askPhone: () => Promise.resolve("notUnlocked"),
      add(asked) {
        added.push(asked);
        return port.add(asked);
      },
    },
  });
  expect(added).toEqual([]);
  expect(end()).toEqual({ state: "confirmingComputer", payload: undefined, told: [] });
});

test("Anders takes a minute to unlock his phone, and it looks for Home Mac from then on", async () => {
  let unlock = () => {};
  const unlocked = new Promise<"unlocked">((resolve) => {
    unlock = () => resolve("unlocked");
  });
  const clock = VirtualClock();
  const actor = make.create({ clock, port: { ...port, askPhone: () => unlocked } });
  actor.send(computerCodeRead.create({ code }));
  actor.send(agreeToComputer.create());
  clock.advance(2 * REACH_COMPUTER_MS);
  unlock();
  await actor.settled();
  expect(actor.state.name).toBe("reachingComputer");
});

test("Anders closes the sheet before he unlocks his phone, and Home Mac isn't added", async () => {
  const added: ComputerCode[] = [];
  const actor = make.create({
    clock: VirtualClock(),
    port: {
      ...port,
      add(asked) {
        added.push(asked);
        return port.add(asked);
      },
    },
  });
  actor.send(computerCodeRead.create({ code }));
  actor.send(agreeToComputer.create());
  actor.send(closeAddComputer.create());
  await actor.settled();
  expect(actor.state.name).toBe("noAddComputerSheet");
  expect(added).toEqual([]);
});

test("The code isn't taken after the 30 seconds, and the sheet that is still open says so", async () => {
  const { actor, clock, end } = await agreed();
  clock.advance(REACH_COMPUTER_MS);
  expect(actor.state.name).toBe("computerNotReached");
  actor.send(refusedAfterClose.create({ code, why: "failed" }));
  expect(end()).toEqual({ state: "computerNotAdded", payload: { why: "failed" }, told: [] });
});
