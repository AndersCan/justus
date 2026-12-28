import { VirtualClock } from "@mantaq/core";
import { recordRuns } from "@mantaq/inspect/record";
import { expect, test } from "vite-plus/test";
import {
  computerShowedSignature,
  computerWasShutOut,
  newPhoneShown,
  OLD_PHONE_ANSWER_MS,
  oldPhoneAgreed,
  oldPhoneRefused,
  personDevicesMachine,
  personLetIn,
  personRemoved,
} from "./person-devices-machine";
import { watchWalk } from "../walk-end";

const make = recordRuns(personDevicesMachine);
const phone = "Anders's phone";
const computer = "Home Mac";
const newPhone = "new phone";

test("Anders joins Maya's album, and Home Mac saves it without Maya doing anything", () => {
  const actor = make.create({ clock: VirtualClock() });
  const end = watchWalk(actor);
  actor.send(personLetIn.create({ phone }));
  actor.send(computerShowedSignature.create({ computer }));
  expect(end()).toEqual({
    state: "givingAlbumToDevices",
    payload: { phone, computers: [computer] },
    told: ["startGiving", "startGiving"],
  });
});

test("Maya removes Anders, and neither his phone nor Home Mac gets anything more", () => {
  const actor = make.create({ clock: VirtualClock() });
  const end = watchWalk(actor);
  actor.send(personLetIn.create({ phone }));
  actor.send(computerShowedSignature.create({ computer }));
  actor.send(personRemoved.create());
  expect(end()).toEqual({
    state: "personOutOfAlbum",
    payload: undefined,
    told: ["startGiving", "startGiving", "stopGiving"],
  });
});

test("Anders lost his phone, and a new one is Admin again through Home Mac", () => {
  const clock = VirtualClock();
  const actor = make.create({ clock });
  const end = watchWalk(actor);
  actor.send(personLetIn.create({ phone }));
  actor.send(computerShowedSignature.create({ computer }));
  actor.send(newPhoneShown.create({ newPhone, broughtBy: computer }));
  clock.advance(OLD_PHONE_ANSWER_MS);
  expect(end()).toEqual({
    state: "givingAlbumToDevices",
    payload: { phone: newPhone, computers: [computer] },
    told: ["startGiving", "startGiving", "followNewPhone", "stopGiving"],
  });
});

test("Home Mac is stolen, and Anders shuts it out from his phone", () => {
  const actor = make.create({ clock: VirtualClock() });
  const end = watchWalk(actor);
  actor.send(personLetIn.create({ phone }));
  actor.send(computerShowedSignature.create({ computer }));
  actor.send(computerWasShutOut.create({ computer, saidBy: phone }));
  actor.send(computerShowedSignature.create({ computer }));
  expect(end()).toEqual({
    state: "givingAlbumToDevices",
    payload: { phone, computers: [] },
    told: ["startGiving", "startGiving", "stopGiving"],
  });
});

test("A thief brings in a phone with the stolen Home Mac, and Anders says it isn't his", () => {
  const actor = make.create({ clock: VirtualClock() });
  const end = watchWalk(actor);
  actor.send(personLetIn.create({ phone }));
  actor.send(computerShowedSignature.create({ computer }));
  actor.send(newPhoneShown.create({ newPhone, broughtBy: computer }));
  actor.send(oldPhoneRefused.create({ newPhone }));
  expect(end()).toEqual({
    state: "givingAlbumToDevices",
    payload: { phone, computers: [] },
    told: ["startGiving", "startGiving", "stopGiving"],
  });
});

test("Anders shuts out Home Mac instead of answering about the new phone, and both are refused", () => {
  const clock = VirtualClock();
  const actor = make.create({ clock });
  const end = watchWalk(actor);
  actor.send(personLetIn.create({ phone }));
  actor.send(computerShowedSignature.create({ computer }));
  actor.send(newPhoneShown.create({ newPhone, broughtBy: computer }));
  actor.send(computerWasShutOut.create({ computer, saidBy: phone }));
  clock.advance(OLD_PHONE_ANSWER_MS);
  expect(end()).toEqual({
    state: "givingAlbumToDevices",
    payload: { phone, computers: [] },
    told: ["startGiving", "startGiving", "stopGiving"],
  });
});

test("Anders shuts out an old computer while the new phone waits, and only that one is refused", () => {
  const clock = VirtualClock();
  const actor = make.create({ clock });
  const oldMac = "Old Mac";
  actor.send(personLetIn.create({ phone }));
  actor.send(computerShowedSignature.create({ computer }));
  actor.send(computerShowedSignature.create({ computer: oldMac }));
  actor.send(newPhoneShown.create({ newPhone, broughtBy: computer }));
  actor.send(computerWasShutOut.create({ computer: oldMac, saidBy: phone }));
  clock.advance(OLD_PHONE_ANSWER_MS);
  expect(actor.snapshot().payload).toEqual({ phone: newPhone, computers: [computer] });
});

test("Home Mac was shut out before Anders joins Maya's album, and never gets it", () => {
  const actor = make.create({ clock: VirtualClock() });
  actor.send(computerWasShutOut.create({ computer, saidBy: phone }));
  actor.send(personLetIn.create({ phone }));
  actor.send(computerShowedSignature.create({ computer }));
  expect(actor.snapshot().payload).toEqual({ phone, computers: [] });
});

test("Anders starts Home Mac over after a shut-out, and it gets the album again", () => {
  const actor = make.create({ clock: VirtualClock() });
  const startedOver = "Home Mac, started over";
  actor.send(personLetIn.create({ phone }));
  actor.send(computerShowedSignature.create({ computer }));
  actor.send(computerWasShutOut.create({ computer, saidBy: phone }));
  actor.send(computerShowedSignature.create({ computer: startedOver }));
  expect(actor.snapshot().payload).toEqual({ phone, computers: [startedOver] });
});

test("A second computer of Anders shows up while a new phone waits, and gets the album", () => {
  const clock = VirtualClock();
  const actor = make.create({ clock });
  const secondMac = "Office Mac";
  actor.send(personLetIn.create({ phone }));
  actor.send(computerShowedSignature.create({ computer }));
  actor.send(newPhoneShown.create({ newPhone, broughtBy: computer }));
  actor.send(computerShowedSignature.create({ computer: secondMac }));
  clock.advance(OLD_PHONE_ANSWER_MS);
  expect(actor.snapshot().payload).toEqual({ phone: newPhone, computers: [computer, secondMac] });
});

test("Anders's no reaches Maya's phone after its wait was over, and the no still wins", () => {
  const clock = VirtualClock();
  const actor = make.create({ clock });
  actor.send(personLetIn.create({ phone }));
  actor.send(computerShowedSignature.create({ computer }));
  actor.send(newPhoneShown.create({ newPhone, broughtBy: computer }));
  clock.advance(OLD_PHONE_ANSWER_MS);
  actor.send(oldPhoneRefused.create({ newPhone }));
  actor.send(computerWasShutOut.create({ computer, saidBy: phone }));
  actor.send(newPhoneShown.create({ newPhone, broughtBy: computer }));
  expect(actor.snapshot().payload).toEqual({ phone, computers: [] });
});

test("Home Mac shows the new phone once more after it took over, and nothing is asked again", () => {
  const clock = VirtualClock();
  const actor = make.create({ clock });
  actor.send(personLetIn.create({ phone }));
  actor.send(computerShowedSignature.create({ computer }));
  actor.send(newPhoneShown.create({ newPhone, broughtBy: computer }));
  actor.send(oldPhoneAgreed.create({ newPhone }));
  const end = watchWalk(actor);
  actor.send(newPhoneShown.create({ newPhone, broughtBy: computer }));
  expect(end()).toEqual({
    state: "givingAlbumToDevices",
    payload: { phone: newPhone, computers: [computer] },
    told: ["followNewPhone"],
  });
});
