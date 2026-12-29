import { CoreError, ErrorCode } from "@ekrooh/bare/core";
import { type BringingState, type ComputerCode, NewPhoneError } from "@justus/core";
import { VirtualClock } from "@mantaq/core";
import { recordRuns } from "@mantaq/inspect/record";
import { expect, test } from "vite-plus/test";
import {
  agreeToNewPhone,
  bringingRead,
  closeNewPhone,
  newPhoneCodeRead,
  newPhoneMachine,
  type NewPhonePort,
  noNewPhoneCodeRead,
  openNewPhone,
  notBroughtAfterClose,
  REACH_OWN_COMPUTER_MS,
  stopBringing,
} from "./new-phone-machine";
import { watchWalk } from "../walk-end";

const make = recordRuns(newPhoneMachine);
const code: ComputerCode = {
  secret: "c0".repeat(32),
  computer: "0c".repeat(32),
  name: "Home Mac",
};
const newCode: ComputerCode = { ...code, secret: "c1".repeat(32) };

/** The backend took the code and looks for the computer; the computer answers later. */
const port: NewPhonePort = {
  bring: (asked) => Promise.resolve([null, { questions: [], ...stands(asked) }]),
};

function stands(asked: ComputerCode, state: BringingState = "reaching") {
  return { bringing: { ...asked, state } };
}

function portThatRefuses(why: string): NewPhonePort {
  return { bring: () => Promise.resolve([new CoreError(why, "refused"), null]) };
}

interface AgreedOptions {
  port: NewPhonePort;
}

/** Anders scans the code on Home Mac with his new phone and agrees. */
async function agreed(options: AgreedOptions = { port }) {
  const clock = VirtualClock();
  const actor = make.create({ clock, port: options.port });
  const end = watchWalk(actor);
  actor.send(openNewPhone.create());
  actor.send(newPhoneCodeRead.create({ code }));
  actor.send(agreeToNewPhone.create());
  await actor.settled();
  return { actor, clock, end };
}

test("Anders lost his phone, and a new one shows his albums through Home Mac", async () => {
  const { actor, end } = await agreed();
  expect(end()).toEqual({ state: "reachingOwnComputer", payload: undefined, told: [] });
  actor.send(bringingRead.create(stands(code, "came")));
  expect(end()).toEqual({ state: "albumsAreBack", payload: undefined, told: [] });
  actor.send(closeNewPhone.create());
  expect(end()).toEqual({
    state: "noNewPhoneSheet",
    payload: undefined,
    told: ["forgetBringing", "showAlbums"],
  });
});

test("The code for the new phone ran out, and Anders uses a new one", async () => {
  const { actor, end } = await agreed();
  actor.send(bringingRead.create(stands(code, "tooOld")));
  expect(end()).toEqual({ state: "albumsNotBack", payload: { why: "tooOld" }, told: [] });
  actor.send(newPhoneCodeRead.create({ code: newCode }));
  actor.send(agreeToNewPhone.create());
  await actor.settled();
  actor.send(bringingRead.create(stands(newCode, "came")));
  expect(end()).toEqual({ state: "albumsAreBack", payload: undefined, told: [] });
});

test("Somebody else used the code for the new phone first", async () => {
  const { actor, end } = await agreed();
  actor.send(bringingRead.create(stands(code, "used")));
  expect(end()).toEqual({ state: "albumsNotBack", payload: { why: "used" }, told: [] });
});

test("Home Mac doesn't answer the new phone within 30 seconds, and its late answer still counts", async () => {
  const { actor, clock, end } = await agreed();
  clock.advance(REACH_OWN_COMPUTER_MS);
  expect(end()).toEqual({ state: "ownComputerNotReached", payload: undefined, told: [] });
  actor.send(bringingRead.create(stands(code, "came")));
  expect(end()).toEqual({ state: "albumsAreBack", payload: undefined, told: [] });
});

test("Anders closes the sheet while his new phone looks for Home Mac, and his albums still come", async () => {
  const { actor, end } = await agreed();
  actor.send(closeNewPhone.create());
  actor.send(openNewPhone.create());
  expect(actor.state.name).toBe("reachingOwnComputer");
  actor.send(closeNewPhone.create());
  actor.send(bringingRead.create(stands(code, "came")));
  expect(end()).toEqual({ state: "albumsAreBack", payload: undefined, told: [] });
});

test("Anders stops looking for Home Mac on his new phone", async () => {
  const { actor, end } = await agreed();
  actor.send(stopBringing.create());
  expect(end()).toEqual({ state: "noNewPhoneSheet", payload: undefined, told: ["forgetBringing"] });
});

test("A late no about the first code for the new phone doesn't stop the second one", async () => {
  const { actor, end } = await agreed();
  actor.send(newPhoneCodeRead.create({ code: newCode }));
  actor.send(agreeToNewPhone.create());
  actor.send(bringingRead.create(stands(code, "tooOld")));
  expect(end()).toEqual({ state: "reachingOwnComputer", payload: undefined, told: [] });
});

test("Somebody sends Anders a link for a new phone, and he doesn't use it", () => {
  const actor = make.create({ clock: VirtualClock(), port });
  const end = watchWalk(actor);
  actor.send(newPhoneCodeRead.create({ code }));
  expect(end()).toEqual({ state: "confirmingNewPhone", payload: undefined, told: [] });
  actor.send(closeNewPhone.create());
  expect(end()).toEqual({ state: "noNewPhoneSheet", payload: undefined, told: [] });
});

test("Anders pastes an invite link where the link for a new phone goes, and then the right one", () => {
  const actor = make.create({ clock: VirtualClock(), port });
  const end = watchWalk(actor);
  actor.send(openNewPhone.create());
  actor.send(noNewPhoneCodeRead.create());
  expect(end()).toEqual({ state: "linkIsNotForNewPhone", payload: undefined, told: [] });
  actor.send(newPhoneCodeRead.create({ code }));
  expect(end()).toEqual({ state: "confirmingNewPhone", payload: undefined, told: [] });
});

test("The phone Anders scans the code with isn't new", async () => {
  const { actor, end } = await agreed({ port: portThatRefuses(NewPhoneError.NOT_NEW) });
  expect(end()).toEqual({ state: "albumsNotBack", payload: { why: "notNew" }, told: [] });
  actor.send(closeNewPhone.create());
  expect(end()).toEqual({ state: "noNewPhoneSheet", payload: undefined, told: ["forgetBringing"] });
});

test("A phone with albums opens the link for a new phone, and hears at once that it can't", () => {
  const actor = make.create({ clock: VirtualClock(), port });
  const end = watchWalk(actor);
  actor.send(newPhoneCodeRead.create({ code, isInUse: true }));
  expect(end()).toEqual({ state: "albumsNotBack", payload: { why: "notNew" }, told: [] });
  actor.send(closeNewPhone.create());
  expect(end()).toEqual({ state: "noNewPhoneSheet", payload: undefined, told: ["forgetBringing"] });
});

test("The new phone can't save what Anders asks, and he tries again", async () => {
  let tries = 0;
  const { actor, end } = await agreed({
    port: {
      bring(asked) {
        tries += 1;
        return tries === 1 ? Promise.reject(new Error("no answer")) : port.bring(asked);
      },
    },
  });
  expect(end()).toEqual({ state: "albumsNotBack", payload: { why: "failed" }, told: [] });
  actor.send(agreeToNewPhone.create());
  await actor.settled();
  actor.send(bringingRead.create(stands(code, "came")));
  expect(end()).toEqual({ state: "albumsAreBack", payload: undefined, told: [] });
});

test("The new phone is too slow to say that it looks for Home Mac, and Anders's albums come all the same", async () => {
  const { actor, end } = await agreed({ port: portThatRefuses(ErrorCode.TIMEOUT) });
  expect(end()).toEqual({ state: "ownComputerNotReached", payload: undefined, told: [] });
  actor.send(bringingRead.create(stands(code, "came")));
  expect(end()).toEqual({ state: "albumsAreBack", payload: undefined, told: [] });
});

test("Home Mac answers the new phone while another code is asked about, and the answer shows after it", () => {
  const actor = make.create({ clock: VirtualClock(), port });
  const end = watchWalk(actor);
  actor.send(newPhoneCodeRead.create({ code: newCode }));
  actor.send(bringingRead.create(stands(code, "came")));
  expect(end()).toEqual({ state: "confirmingNewPhone", payload: undefined, told: [] });
  actor.send(closeNewPhone.create());
  expect(end()).toEqual({ state: "albumsAreBack", payload: undefined, told: [] });
});

test("The code for the new phone isn't taken after the 30 seconds, and the sheet that is still open says so", async () => {
  const { actor, clock, end } = await agreed();
  clock.advance(REACH_OWN_COMPUTER_MS);
  expect(actor.state.name).toBe("ownComputerNotReached");
  actor.send(notBroughtAfterClose.create({ code, why: "failed" }));
  expect(end()).toEqual({ state: "albumsNotBack", payload: { why: "failed" }, told: [] });
});
