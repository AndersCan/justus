import { VirtualClock } from "@mantaq/core";
import { recordRuns } from "@mantaq/inspect/record";
import { expect, test } from "vite-plus/test";
import {
  codeWasEntered,
  COMPUTER_CODE_MS,
  computerCodeMachine,
  hideNewPhoneCode,
  newPhoneCame,
  showCodeForNewPhone,
  showNewCode,
  shutOutHeard,
  startComputerOver,
} from "./computer-code-machine";
import { onOutput } from "@mantaq/sugar";
import { watchWalk } from "../walk-end";

const make = recordRuns(computerCodeMachine);
const person = "Anders";
const code = "river-lamp";
const nextCode = "cloud-stone";
const phoneCode = "moss-bell";

test("Anders adds Home Mac with its code, and it starts saving all his albums", () => {
  const actor = make.create({ clock: VirtualClock() });
  actor.send(showNewCode.create({ code }));
  const end = watchWalk(actor);
  actor.send(codeWasEntered.create({ code, person }));
  expect(end()).toEqual({
    state: "belongsToPerson",
    payload: { person },
    told: ["saveEveryAlbum"],
  });
});

test("The code on Home Mac ran out, and Anders uses a new one", () => {
  const clock = VirtualClock();
  const actor = make.create({ clock });
  actor.send(showNewCode.create({ code }));
  const end = watchWalk(actor);
  clock.advance(COMPUTER_CODE_MS);
  expect(actor.state.name).toBe("codeRanOut");
  actor.send(codeWasEntered.create({ code, person }));
  actor.send(showNewCode.create({ code: nextCode }));
  actor.send(codeWasEntered.create({ code: nextCode, person }));
  expect(end()).toEqual({
    state: "belongsToPerson",
    payload: { person },
    told: ["sayCodeTooOld", "saveEveryAlbum"],
  });
});

test("Somebody else used the code on Home Mac first, and Anders starts it over", () => {
  const actor = make.create({ clock: VirtualClock() });
  actor.send(showNewCode.create({ code }));
  const end = watchWalk(actor);
  actor.send(codeWasEntered.create({ code, person: "Kim" }));
  actor.send(codeWasEntered.create({ code, person }));
  actor.send(startComputerOver.create({ code: nextCode }));
  actor.send(codeWasEntered.create({ code: nextCode, person }));
  expect(end()).toEqual({
    state: "belongsToPerson",
    payload: { person },
    told: [
      "saveEveryAlbum",
      "sayCodeUsed",
      "sayStartedOver",
      "deleteEverythingSaved",
      "saveEveryAlbum",
    ],
  });
});

test("Anders's phone missed the answer, and the same code tells it again", () => {
  const actor = make.create({ clock: VirtualClock() });
  actor.send(showNewCode.create({ code }));
  const end = watchWalk(actor);
  actor.send(codeWasEntered.create({ code, person }));
  actor.send(codeWasEntered.create({ code, person }));
  expect(end()).toEqual({
    state: "belongsToPerson",
    payload: { person },
    told: ["saveEveryAlbum", "saveEveryAlbum"],
  });
});

test("Anders lost his phone, and a new one is Admin again through Home Mac", () => {
  const actor = make.create({ clock: VirtualClock() });
  actor.send(showNewCode.create({ code }));
  const end = watchWalk(actor);
  actor.send(codeWasEntered.create({ code, person }));
  actor.send(showCodeForNewPhone.create({ code: phoneCode }));
  actor.send(newPhoneCame.create({ code: phoneCode, phone: "new phone" }));
  expect(end()).toEqual({
    state: "belongsToPerson",
    payload: { person },
    told: ["saveEveryAlbum", "bringInNewPhone"],
  });
});

test("Home Mac is stolen, and Anders shuts it out from his phone", () => {
  const actor = make.create({ clock: VirtualClock() });
  actor.send(showNewCode.create({ code }));
  const end = watchWalk(actor);
  actor.send(codeWasEntered.create({ code, person }));
  actor.send(shutOutHeard.create());
  expect(end()).toEqual({
    state: "shutOutByPerson",
    payload: undefined,
    told: ["saveEveryAlbum", "deleteEverythingSaved"],
  });
});

test("A phone comes with a code for a new phone that no longer shows", () => {
  const clock = VirtualClock();
  const actor = make.create({ clock });
  actor.send(showNewCode.create({ code }));
  const end = watchWalk(actor);
  actor.send(codeWasEntered.create({ code, person }));
  actor.send(showCodeForNewPhone.create({ code: phoneCode }));
  clock.advance(COMPUTER_CODE_MS);
  actor.send(newPhoneCame.create({ code: phoneCode, phone: "new phone" }));
  expect(end()).toEqual({
    state: "belongsToPerson",
    payload: { person },
    told: ["saveEveryAlbum", "sayCodeTooOld"],
  });
});

test("The new phone missed the answer, and the same code tells it again", () => {
  const actor = make.create({ clock: VirtualClock() });
  actor.send(showNewCode.create({ code }));
  const end = watchWalk(actor);
  const phone = "new phone";
  actor.send(codeWasEntered.create({ code, person }));
  actor.send(showCodeForNewPhone.create({ code: phoneCode }));
  actor.send(newPhoneCame.create({ code: phoneCode, phone }));
  actor.send(newPhoneCame.create({ code: phoneCode, phone }));
  expect(end()).toEqual({
    state: "belongsToPerson",
    payload: { person },
    told: ["saveEveryAlbum", "bringInNewPhone", "bringInNewPhone"],
  });
});

test("Home Mac is started over, and the phone it brought in before is not told again", () => {
  const actor = make.create({ clock: VirtualClock() });
  actor.send(showNewCode.create({ code }));
  const phone = "new phone";
  actor.send(codeWasEntered.create({ code, person }));
  actor.send(showCodeForNewPhone.create({ code: phoneCode }));
  actor.send(newPhoneCame.create({ code: phoneCode, phone }));
  actor.send(startComputerOver.create({ code: nextCode }));
  actor.send(codeWasEntered.create({ code: nextCode, person: "Kim" }));
  const end = watchWalk(actor);
  actor.send(newPhoneCame.create({ code: phoneCode, phone }));
  expect(end().told).toEqual(["sayCodeTooOld"]);
});

test("A new code on Home Mac gets its own full time", () => {
  const clock = VirtualClock();
  const actor = make.create({ clock });
  actor.send(showNewCode.create({ code }));
  clock.advance(COMPUTER_CODE_MS - 1);
  actor.send(showNewCode.create({ code: nextCode }));
  clock.advance(COMPUTER_CODE_MS - 1);
  const stillShown = actor.state.name;
  clock.advance(1);
  expect([stillShown, actor.state.name]).toEqual(["showingCode", "codeRanOut"]);
});

test("Anders starts Home Mac over while a code for a new phone shows", () => {
  const actor = make.create({ clock: VirtualClock() });
  actor.send(showNewCode.create({ code }));
  const end = watchWalk(actor);
  actor.send(codeWasEntered.create({ code, person }));
  actor.send(showCodeForNewPhone.create({ code: phoneCode }));
  actor.send(startComputerOver.create({ code: nextCode }));
  expect(end()).toEqual({
    state: "showingCode",
    payload: { code: nextCode },
    told: ["saveEveryAlbum", "sayStartedOver", "deleteEverythingSaved"],
  });
});

test("A phone with a code that was replaced is told it is too old, and the new code still works", () => {
  const actor = computerCodeMachine.create({ clock: VirtualClock() });
  const told: unknown[] = [];
  onOutput(actor, (output) => told.push(output));
  actor.send(showNewCode.create({ code }));
  actor.send(showNewCode.create({ code: nextCode }));
  actor.send(codeWasEntered.create({ code, person }));
  expect([actor.state.name, told]).toEqual([
    "showingCode",
    [expect.objectContaining({ type: "sayCodeTooOld", payload: { code } })],
  ]);
});

test("Anders closes the code for a new phone before one comes, and the computer belongs to him", () => {
  const actor = computerCodeMachine.create({ clock: VirtualClock() });
  const end = watchWalk(actor);
  actor.send(showNewCode.create({ code }));
  actor.send(codeWasEntered.create({ code, person }));
  actor.send(showCodeForNewPhone.create({ code: phoneCode }));
  actor.send(hideNewPhoneCode.create());
  expect(end()).toEqual({
    state: "belongsToPerson",
    payload: { person },
    told: ["saveEveryAlbum"],
  });
});

test("A new phone with a code that was replaced is told it is too old, and the code for a new phone still works", () => {
  const actor = computerCodeMachine.create({ clock: VirtualClock() });
  const told: unknown[] = [];
  onOutput(actor, (output) => told.push(output));
  actor.send(showNewCode.create({ code }));
  actor.send(codeWasEntered.create({ code, person }));
  actor.send(showCodeForNewPhone.create({ code: phoneCode }));
  actor.send(newPhoneCame.create({ code: nextCode, phone: "new phone" }));
  expect([actor.state.name, told]).toEqual([
    "showingNewPhoneCode",
    [
      expect.objectContaining({ type: "saveEveryAlbum" }),
      expect.objectContaining({ type: "sayCodeTooOld", payload: { code: nextCode } }),
    ],
  ]);
});

test("Home Mac is stolen while a code for a new phone shows, and Anders shuts it out", () => {
  const actor = computerCodeMachine.create({ clock: VirtualClock() });
  const told: unknown[] = [];
  onOutput(actor, (output) => told.push(output));
  actor.send(showNewCode.create({ code }));
  actor.send(codeWasEntered.create({ code, person }));
  actor.send(showCodeForNewPhone.create({ code: phoneCode }));
  actor.send(shutOutHeard.create());
  expect([actor.state.name, told.slice(-1)]).toEqual([
    "shutOutByPerson",
    [expect.objectContaining({ type: "deleteEverythingSaved" })],
  ]);
});
