import { recordRuns } from "@mantaq/inspect/record";
import { expect, test } from "vite-plus/test";
import {
  askToShutOut,
  confirmShutOut,
  newPhoneAsked,
  newPhoneTookOver,
  openComputer,
  phonesLeftToTell,
  sayNewPhoneIsMine,
  sayNewPhoneIsNotMine,
  shutOutComputerMachine,
} from "./shut-out-computer-machine";
import { watchWalk } from "../walk-end";

const make = recordRuns(shutOutComputerMachine);
const computer = "Home Mac";
const newPhone = "new phone";

test("Home Mac is stolen, and Anders shuts it out from his phone", () => {
  const actor = make.create({});
  const end = watchWalk(actor);
  actor.send(openComputer.create({ computer }));
  actor.send(askToShutOut.create());
  actor.send(confirmShutOut.create({ phonesLeft: 3 }));
  expect(actor.state.name).toBe("tellingOtherPhones");
  actor.send(phonesLeftToTell.create({ phonesLeft: 0 }));
  expect(end()).toEqual({ state: "everyPhoneRefuses", payload: { computer }, told: ["shutOut"] });
});

test("A thief brings in a phone with the stolen Home Mac, and Anders says it isn't his", () => {
  const actor = make.create({});
  const end = watchWalk(actor);
  actor.send(newPhoneAsked.create({ computer, newPhone }));
  actor.send(sayNewPhoneIsNotMine.create({ phonesLeft: 3 }));
  expect(end()).toEqual({
    state: "tellingOtherPhones",
    payload: { computer, phonesLeft: 3 },
    told: ["refuseNewPhone", "shutOut"],
  });
});

test("Anders has both phones and says the new one is his", () => {
  const actor = make.create({});
  const end = watchWalk(actor);
  actor.send(newPhoneAsked.create({ computer, newPhone }));
  actor.send(sayNewPhoneIsMine.create());
  expect(end()).toEqual({
    state: "movedToNewPhone",
    payload: undefined,
    told: ["agreeToNewPhone", "deleteAlbumsOnOldPhone"],
  });
});

test("Anders finds the lost phone after the new one took over, and it loses the albums", () => {
  const actor = make.create({});
  const end = watchWalk(actor);
  actor.send(newPhoneTookOver.create());
  expect(end()).toEqual({
    state: "movedToNewPhone",
    payload: undefined,
    told: ["deleteAlbumsOnOldPhone"],
  });
});
