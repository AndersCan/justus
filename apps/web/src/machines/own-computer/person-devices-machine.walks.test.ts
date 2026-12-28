import { VirtualClock } from "@mantaq/core";
import { recordRuns } from "@mantaq/inspect/record";
import { expect, test } from "vite-plus/test";
import {
  computerShowedSignature,
  computerWasShutOut,
  newPhoneShown,
  OLD_PHONE_ANSWER_MS,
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

test("Maya removes Anders, and both his phone and Home Mac lose the album", () => {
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
  actor.send(computerWasShutOut.create({ computer }));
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
  actor.send(oldPhoneRefused.create());
  expect(end()).toEqual({
    state: "givingAlbumToDevices",
    payload: { phone, computers: [] },
    told: ["startGiving", "startGiving", "stopGiving"],
  });
});
