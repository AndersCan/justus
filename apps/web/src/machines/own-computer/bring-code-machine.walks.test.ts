import { CoreError, ErrorCode } from "@ekrooh/bare/core";
import { type AddingState, type ComputerCode, ComputerError } from "@justus/core";
import { VirtualClock } from "@mantaq/core";
import { recordRuns } from "@mantaq/inspect/record";
import { expect, test } from "vite-plus/test";
import {
  bringCodeMachine,
  type BringCodePort,
  attemptRead,
  agreeToCode,
  closeCodeSheet,
  codeRead,
  wrongLinkRead,
  openCodeSheet,
  REACH_COMPUTER_MS,
  refusalRead,
  stopLooking,
} from "./bring-code-machine";
import { watchWalk } from "../walk-end";

const make = recordRuns(bringCodeMachine);
const code: ComputerCode = {
  secret: "c0".repeat(32),
  computer: "0c".repeat(32),
  name: "Home Mac",
};
const newCode: ComputerCode = { ...code, secret: "c1".repeat(32) };

/** The backend took the code and looks for the computer; the computer answers later. */
const port: BringCodePort = {
  bring: (asked) => Promise.resolve([null, stands(asked)]),
  askPhone: () => Promise.resolve("unlocked"),
};

function stands(asked: ComputerCode, state: AddingState = "reaching") {
  return { attempt: { ...asked, state } };
}

function portThatRefuses(why: string): BringCodePort {
  return { ...port, bring: () => Promise.resolve([new CoreError(why, "refused"), null]) };
}

interface AgreedOptions {
  port: BringCodePort;
}

/** Anders scans the code on Home Mac and agrees. */
async function agreed(options: AgreedOptions = { port }) {
  const clock = VirtualClock();
  const actor = make.create({ clock, port: options.port });
  const end = watchWalk(actor);
  actor.send(openCodeSheet.create());
  actor.send(codeRead.create({ code }));
  actor.send(agreeToCode.create());
  await actor.settled();
  return { actor, clock, end };
}

test("Anders adds Home Mac with its code, and it starts saving all his albums", async () => {
  const { actor, end } = await agreed();
  actor.send(attemptRead.create(stands(code, "added")));
  expect(end()).toEqual({ state: "codeWorked", payload: undefined, told: [] });
  actor.send(closeCodeSheet.create());
  expect(end()).toMatchObject({ state: "noCodeSheet", told: ["forgetCode"] });
});

test("The code on Home Mac ran out, and Anders uses a new one", async () => {
  const { actor, end } = await agreed();
  actor.send(attemptRead.create(stands(code, "tooOld")));
  expect(end().payload).toEqual({ why: "tooOld" });
  actor.send(codeRead.create({ code: newCode }));
  actor.send(agreeToCode.create());
  await actor.settled();
  actor.send(attemptRead.create(stands(newCode, "added")));
  expect(end()).toEqual({ state: "codeWorked", payload: undefined, told: [] });
});

test("Somebody else used the code on Home Mac first", async () => {
  const { actor, end } = await agreed();
  actor.send(attemptRead.create(stands(code, "used")));
  expect(end()).toEqual({ state: "codeRefused", payload: { why: "used" }, told: [] });
});

test("Home Mac doesn't answer within 30 seconds, and its late answer still counts", async () => {
  const { actor, clock, end } = await agreed();
  clock.advance(REACH_COMPUTER_MS);
  expect(actor.state.name).toBe("computerNotReached");
  actor.send(attemptRead.create(stands(code, "added")));
  expect(end().state).toBe("codeWorked");
});

test("Anders closes the sheet while his phone looks for Home Mac, and its yes still shows", async () => {
  const { actor, end } = await agreed();
  actor.send(closeCodeSheet.create());
  actor.send(openCodeSheet.create());
  expect(actor.state.name).toBe("reachingComputer");
  actor.send(closeCodeSheet.create());
  actor.send(attemptRead.create(stands(code, "added")));
  expect(end()).toEqual({ state: "codeWorked", payload: undefined, told: [] });
});

test("A late no about the first code doesn't stop the second one", async () => {
  const { actor } = await agreed();
  actor.send(codeRead.create({ code: newCode }));
  actor.send(agreeToCode.create());
  await actor.settled();
  actor.send(attemptRead.create(stands(code, "tooOld")));
  expect(actor.state.name).toBe("reachingComputer");
});

test("Anders stops looking for Home Mac, in the sheet or in the list", async () => {
  const { actor, end } = await agreed();
  actor.send(stopLooking.create());
  expect(actor.state.name).toBe("noCodeSheet");
  actor.send(stopLooking.create());
  expect(end().told).toEqual(["forgetCode", "forgetCode"]);
});

test("Somebody sends Anders the link of their computer, and he doesn't add it", () => {
  const actor = make.create({ clock: VirtualClock(), port });
  const end = watchWalk(actor);
  actor.send(codeRead.create({ code }));
  expect(actor.state.name).toBe("confirmingComputer");
  actor.send(closeCodeSheet.create());
  expect(end()).toEqual({ state: "noCodeSheet", payload: undefined, told: [] });
});

test("Anders pastes an invite link where the link of a computer goes", () => {
  const actor = make.create({ clock: VirtualClock(), port });
  actor.send(openCodeSheet.create());
  actor.send(wrongLinkRead.create());
  expect(actor.state.name).toBe("linkIsWrong");
});

test("Home Mac answers while Anders's app is closed or another code is on screen", () => {
  const actor = make.create({ clock: VirtualClock(), port });
  actor.send(openCodeSheet.create());
  actor.send(attemptRead.create(stands(code, "full")));
  expect(actor.state.name).toBe("enteringCode");
  actor.send(closeCodeSheet.create());
  expect(actor.snapshot().payload).toEqual({ why: "full" });
});

test.each([
  [ComputerError.IS_OWNED, "owned"],
  [ComputerError.WRITE_FAILED, "failed"],
])("The code isn't taken: %s", async (refusal, why) => {
  const { end } = await agreed({ port: portThatRefuses(refusal) });
  expect(end()).toEqual({ state: "codeRefused", payload: { why }, told: [] });
});

test("The backend doesn't answer, and the sheet offers to try again", async () => {
  const { end } = await agreed({
    port: { ...port, bring: () => Promise.reject(new Error("no answer")) },
  });
  expect(end().payload).toEqual({ why: "failed" });
});

test("The backend is too slow to say that it looks for Home Mac, and Home Mac is added all the same", async () => {
  const { actor, end } = await agreed({ port: portThatRefuses(ErrorCode.TIMEOUT) });
  expect(end()).toEqual({ state: "computerNotReached", payload: undefined, told: [] });
  actor.send(attemptRead.create(stands(code, "added")));
  expect(end()).toEqual({ state: "codeWorked", payload: undefined, told: [] });
});

test("Anders opens a second computer's link, and the sheet asks about that one", () => {
  const actor = make.create({ clock: VirtualClock(), port });
  const drawn: unknown[] = [];
  actor.send(codeRead.create({ code }));
  actor.on("change", { fn: ({ context }) => drawn.push(context.asked) });
  actor.send(codeRead.create({ code: newCode }));
  expect(drawn.at(-1)).toEqual(newCode);
});

test("Anders agrees but doesn't unlock his phone, and Home Mac isn't added", async () => {
  const added: ComputerCode[] = [];
  const { end } = await agreed({
    port: {
      askPhone: () => Promise.resolve("notUnlocked"),
      bring(asked) {
        added.push(asked);
        return port.bring(asked);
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
  actor.send(codeRead.create({ code }));
  actor.send(agreeToCode.create());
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
      bring(asked) {
        added.push(asked);
        return port.bring(asked);
      },
    },
  });
  actor.send(codeRead.create({ code }));
  actor.send(agreeToCode.create());
  actor.send(closeCodeSheet.create());
  await actor.settled();
  expect(actor.state.name).toBe("noCodeSheet");
  expect(added).toEqual([]);
});

test("The code isn't taken after the 30 seconds, and the sheet that is still open says so", async () => {
  const { actor, clock, end } = await agreed();
  clock.advance(REACH_COMPUTER_MS);
  expect(actor.state.name).toBe("computerNotReached");
  actor.send(refusalRead.create({ code, why: "failed" }));
  expect(end()).toEqual({ state: "codeRefused", payload: { why: "failed" }, told: [] });
});
