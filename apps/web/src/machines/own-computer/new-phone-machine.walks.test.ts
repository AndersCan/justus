import { VirtualClock } from "@mantaq/core";
import { recordRuns } from "@mantaq/inspect/record";
import { expect, test } from "vite-plus/test";
import {
  albumsCameBack,
  bringAlbumsBack,
  enterNewPhoneCode,
  goBackToStart,
  newPhoneCodeWasTooOld,
  newPhoneMachine,
  oldPhoneSaidNo,
  otherPhonesFollow,
  REACH_OWN_COMPUTER_MS,
} from "./new-phone-machine";
import { watchWalk } from "../walk-end";

const make = recordRuns(newPhoneMachine);
const person = "Anders";
const code = "moss-bell";

test("Anders lost his phone, and a new one is Admin again through Home Mac", () => {
  const actor = make.create({ clock: VirtualClock() });
  const end = watchWalk(actor);
  actor.send(bringAlbumsBack.create());
  actor.send(enterNewPhoneCode.create({ code }));
  actor.send(albumsCameBack.create({ code, person }));
  expect(actor.state.name).toBe("albumsBackToLookAt");
  actor.send(otherPhonesFollow.create());
  expect(end()).toEqual({ state: "backAsAdmin", payload: { person }, told: ["claimAsNewPhone"] });
});

test("A thief brings in a phone with the stolen Home Mac, and Anders says it isn't his", () => {
  const actor = make.create({ clock: VirtualClock() });
  const end = watchWalk(actor);
  actor.send(bringAlbumsBack.create());
  actor.send(enterNewPhoneCode.create({ code }));
  actor.send(albumsCameBack.create({ code, person }));
  actor.send(oldPhoneSaidNo.create());
  expect(end()).toEqual({
    state: "refusedByOldPhone",
    payload: undefined,
    told: ["claimAsNewPhone", "deleteAlbumsHere"],
  });
});

test("The code for a new phone no longer works, and then Home Mac doesn't answer", () => {
  const clock = VirtualClock();
  const actor = make.create({ clock });
  actor.send(bringAlbumsBack.create());
  actor.send(enterNewPhoneCode.create({ code }));
  actor.send(newPhoneCodeWasTooOld.create({ code }));
  const first = actor.state.name;
  actor.send(enterNewPhoneCode.create({ code: "fern-coin" }));
  clock.advance(REACH_OWN_COMPUTER_MS);
  expect([first, actor.state.name]).toEqual(["newPhoneCodeTooOld", "ownComputerNotReached"]);
});

test("Anders goes back while the new phone looks for Home Mac, and the albums still come", () => {
  const actor = make.create({ clock: VirtualClock() });
  actor.send(bringAlbumsBack.create());
  actor.send(enterNewPhoneCode.create({ code }));
  actor.send(goBackToStart.create());
  actor.send(albumsCameBack.create({ code, person }));
  expect(actor.state.name).toBe("albumsBackToLookAt");
});

test("Anders's no is heard after the thief's phone took over, and it loses the albums", () => {
  const actor = make.create({ clock: VirtualClock() });
  actor.send(bringAlbumsBack.create());
  actor.send(enterNewPhoneCode.create({ code }));
  actor.send(albumsCameBack.create({ code, person }));
  actor.send(otherPhonesFollow.create());
  actor.send(oldPhoneSaidNo.create());
  expect(actor.state.name).toBe("refusedByOldPhone");
});

test("Anders says no before the albums reach the thief's phone, and they never come", () => {
  const actor = make.create({ clock: VirtualClock() });
  actor.send(bringAlbumsBack.create());
  actor.send(enterNewPhoneCode.create({ code }));
  actor.send(oldPhoneSaidNo.create());
  actor.send(albumsCameBack.create({ code, person }));
  expect(actor.state.name).toBe("refusedByOldPhone");
});
