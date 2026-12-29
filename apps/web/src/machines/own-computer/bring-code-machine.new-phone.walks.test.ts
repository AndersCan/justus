import { CoreError, ErrorCode } from "@ekrooh/bare/core";
import { type BringingState, type ComputerCode, NewPhoneError } from "@justus/core";
import { VirtualClock } from "@mantaq/core";
import { recordRuns } from "@mantaq/inspect/record";
import { onOutput } from "@mantaq/sugar";
import { expect, test } from "vite-plus/test";
import {
  agreeToCode,
  attemptRead,
  closeCodeSheet,
  codeRead,
  bringCodeMachine,
  type BringCodePort,
  wrongLinkRead,
  openCodeSheet,
  refusalRead,
  REACH_COMPUTER_MS,
  showAlbums,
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
  askPhone: () => Promise.resolve("noScreenLock"),
};

function stands(asked: ComputerCode, state: BringingState = "reaching") {
  return { attempt: { ...asked, state } };
}

function portThatRefuses(why: string): BringCodePort {
  return { ...port, bring: () => Promise.resolve([new CoreError(why, "refused"), null]) };
}

interface AgreedOptions {
  port: BringCodePort;
}

/** Anders scans the code on Home Mac with his new phone and agrees. */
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

test("Anders lost his phone, and a new one shows his albums through Home Mac", async () => {
  const { actor, end } = await agreed();
  expect(end()).toEqual({ state: "reachingComputer", payload: undefined, told: [] });
  actor.send(attemptRead.create(stands(code, "came")));
  expect(end()).toEqual({ state: "codeWorked", payload: undefined, told: [] });
  actor.send(closeCodeSheet.create());
  expect(end()).toEqual({
    state: "noCodeSheet",
    payload: undefined,
    told: ["forgetCode", "showAlbums"],
  });
});

test("The code for the new phone ran out, and Anders uses a new one", async () => {
  const { actor, end } = await agreed();
  actor.send(attemptRead.create(stands(code, "tooOld")));
  expect(end()).toEqual({ state: "codeRefused", payload: { why: "tooOld" }, told: [] });
  actor.send(codeRead.create({ code: newCode }));
  actor.send(agreeToCode.create());
  await actor.settled();
  actor.send(attemptRead.create(stands(newCode, "came")));
  expect(end()).toEqual({ state: "codeWorked", payload: undefined, told: [] });
});

test("Somebody else used the code for the new phone first", async () => {
  const { actor, end } = await agreed();
  actor.send(attemptRead.create(stands(code, "used")));
  expect(end()).toEqual({ state: "codeRefused", payload: { why: "used" }, told: [] });
});

test("Home Mac doesn't answer the new phone within 30 seconds, and its late answer still counts", async () => {
  const { actor, clock, end } = await agreed();
  clock.advance(REACH_COMPUTER_MS);
  expect(end()).toEqual({ state: "computerNotReached", payload: undefined, told: [] });
  actor.send(attemptRead.create(stands(code, "came")));
  expect(end()).toEqual({ state: "codeWorked", payload: undefined, told: [] });
});

test("Anders closes the sheet while his new phone looks for Home Mac, and his albums still come", async () => {
  const { actor, end } = await agreed();
  actor.send(closeCodeSheet.create());
  actor.send(openCodeSheet.create());
  expect(actor.state.name).toBe("reachingComputer");
  actor.send(closeCodeSheet.create());
  actor.send(attemptRead.create(stands(code, "came")));
  expect(end()).toEqual({ state: "codeWorked", payload: undefined, told: [] });
});

test("Anders stops looking for Home Mac on his new phone", async () => {
  const { actor, end } = await agreed();
  actor.send(stopLooking.create());
  expect(end()).toEqual({ state: "noCodeSheet", payload: undefined, told: ["forgetCode"] });
});

test("A late no about the first code for the new phone doesn't stop the second one", async () => {
  const { actor, end } = await agreed();
  actor.send(codeRead.create({ code: newCode }));
  actor.send(agreeToCode.create());
  await actor.settled();
  actor.send(attemptRead.create(stands(code, "tooOld")));
  expect(end()).toEqual({ state: "reachingComputer", payload: undefined, told: [] });
});

test("Somebody sends Anders a link for a new phone, and he doesn't use it", () => {
  const actor = make.create({ clock: VirtualClock(), port });
  const end = watchWalk(actor);
  actor.send(codeRead.create({ code }));
  expect(end()).toEqual({ state: "confirmingComputer", payload: undefined, told: [] });
  actor.send(closeCodeSheet.create());
  expect(end()).toEqual({ state: "noCodeSheet", payload: undefined, told: [] });
});

test("Anders pastes an invite link where the link for a new phone goes, and then the right one", () => {
  const actor = make.create({ clock: VirtualClock(), port });
  const end = watchWalk(actor);
  actor.send(openCodeSheet.create());
  actor.send(wrongLinkRead.create());
  expect(end()).toEqual({ state: "linkIsWrong", payload: undefined, told: [] });
  actor.send(codeRead.create({ code }));
  expect(end()).toEqual({ state: "confirmingComputer", payload: undefined, told: [] });
});

test("The phone Anders scans the code with isn't new", async () => {
  const { actor, end } = await agreed({ port: portThatRefuses(NewPhoneError.NOT_NEW) });
  expect(end()).toEqual({ state: "codeRefused", payload: { why: "notNew" }, told: [] });
  actor.send(closeCodeSheet.create());
  expect(end()).toEqual({ state: "noCodeSheet", payload: undefined, told: ["forgetCode"] });
});

test("A phone with albums opens the link for a new phone, and hears at once that it can't", () => {
  const actor = make.create({ clock: VirtualClock(), port });
  const end = watchWalk(actor);
  actor.send(codeRead.create({ code, isInUse: true }));
  expect(end()).toEqual({ state: "codeRefused", payload: { why: "notNew" }, told: [] });
  actor.send(closeCodeSheet.create());
  expect(end()).toEqual({ state: "noCodeSheet", payload: undefined, told: ["forgetCode"] });
});

test("The new phone can't save what Anders asks, and he tries again", async () => {
  let tries = 0;
  const { actor, end } = await agreed({
    port: {
      ...port,
      bring(asked) {
        tries += 1;
        return tries === 1 ? Promise.reject(new Error("no answer")) : port.bring(asked);
      },
    },
  });
  expect(end()).toEqual({ state: "codeRefused", payload: { why: "failed" }, told: [] });
  actor.send(agreeToCode.create());
  await actor.settled();
  actor.send(attemptRead.create(stands(code, "came")));
  expect(end()).toEqual({ state: "codeWorked", payload: undefined, told: [] });
});

test("The new phone is too slow to say that it looks for Home Mac, and Anders's albums come all the same", async () => {
  const { actor, end } = await agreed({ port: portThatRefuses(ErrorCode.TIMEOUT) });
  expect(end()).toEqual({ state: "computerNotReached", payload: undefined, told: [] });
  actor.send(attemptRead.create(stands(code, "came")));
  expect(end()).toEqual({ state: "codeWorked", payload: undefined, told: [] });
});

test("Home Mac answers the new phone while another code is asked about, and the answer shows after it", () => {
  const actor = make.create({ clock: VirtualClock(), port });
  const end = watchWalk(actor);
  actor.send(codeRead.create({ code: newCode }));
  actor.send(attemptRead.create(stands(code, "came")));
  expect(end()).toEqual({ state: "confirmingComputer", payload: undefined, told: [] });
  actor.send(closeCodeSheet.create());
  expect(end()).toEqual({ state: "codeWorked", payload: undefined, told: [] });
});

test("The code for the new phone isn't taken after the 30 seconds, and the sheet that is still open says so", async () => {
  const { actor, clock, end } = await agreed();
  clock.advance(REACH_COMPUTER_MS);
  expect(actor.state.name).toBe("computerNotReached");
  actor.send(refusalRead.create({ code, why: "failed" }));
  expect(end()).toEqual({ state: "codeRefused", payload: { why: "failed" }, told: [] });
});

test("Anders opens the link again while his albums are back, and still goes on to them", async () => {
  const { actor, end } = await agreed();
  actor.send(attemptRead.create({ attempt: { ...code, state: "came", person: "Anders" } }));
  actor.send(codeRead.create({ code, isInUse: true }));
  expect(end().state).toBe("codeWorked");
  const shown: unknown[] = [];
  onOutput(actor, (output) => {
    if (showAlbums.is(output)) shown.push(output.payload);
  });
  actor.send(closeCodeSheet.create());
  expect(shown).toEqual([{ person: "Anders" }]);
});
