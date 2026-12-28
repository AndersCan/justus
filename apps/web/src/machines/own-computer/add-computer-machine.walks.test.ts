import { VirtualClock } from "@mantaq/core";
import { recordRuns } from "@mantaq/inspect/record";
import { expect, test } from "vite-plus/test";
import {
  addComputerMachine,
  closeAddComputer,
  codeWasTooOld,
  codeWasUsed,
  computerAdded,
  computerIsGone,
  enterComputerCode,
  openAddComputer,
  photosLeftChanged,
  REACH_COMPUTER_MS,
} from "./add-computer-machine";
import { watchWalk } from "../walk-end";

const make = recordRuns(addComputerMachine);
const computer = "Home Mac";

test("Anders adds Home Mac with its code, and it starts saving all his albums", () => {
  const actor = make.create({ clock: VirtualClock() });
  const end = watchWalk(actor);
  actor.send(openAddComputer.create());
  actor.send(enterComputerCode.create({ code: "river-lamp" }));
  actor.send(computerAdded.create({ code: "river-lamp", computer, photosLeft: 55 }));
  actor.send(photosLeftChanged.create({ photosLeft: 42 }));
  expect(end()).toEqual({
    state: "savingAlbums",
    payload: { computer, photosLeft: 42 },
    told: ["claimComputer"],
  });
});

test("Home Mac has saved everything, and a new photo starts the count again", () => {
  const actor = make.create({ clock: VirtualClock() });
  actor.send(openAddComputer.create());
  actor.send(enterComputerCode.create({ code: "river-lamp" }));
  actor.send(computerAdded.create({ code: "river-lamp", computer, photosLeft: 1 }));
  actor.send(photosLeftChanged.create({ photosLeft: 0 }));
  const saved = actor.state.name;
  actor.send(photosLeftChanged.create({ photosLeft: 1 }));
  expect([saved, actor.state.name]).toEqual(["everyAlbumSaved", "savingAlbums"]);
});

test("The code on Home Mac ran out, and Anders uses a new one", () => {
  const actor = make.create({ clock: VirtualClock() });
  const end = watchWalk(actor);
  actor.send(openAddComputer.create());
  actor.send(enterComputerCode.create({ code: "river-lamp" }));
  actor.send(codeWasTooOld.create({ code: "river-lamp" }));
  expect(actor.state.name).toBe("codeTooOld");
  actor.send(enterComputerCode.create({ code: "cloud-stone" }));
  actor.send(computerAdded.create({ code: "cloud-stone", computer, photosLeft: 55 }));
  expect(end()).toEqual({
    state: "savingAlbums",
    payload: { computer, photosLeft: 55 },
    told: ["claimComputer", "claimComputer"],
  });
});

test("Somebody else used the code on Home Mac first, and Anders starts it over", () => {
  const actor = make.create({ clock: VirtualClock() });
  const end = watchWalk(actor);
  actor.send(openAddComputer.create());
  actor.send(enterComputerCode.create({ code: "river-lamp" }));
  actor.send(codeWasUsed.create({ code: "river-lamp" }));
  expect(actor.state.name).toBe("codeUsedBySomebodyElse");
  actor.send(enterComputerCode.create({ code: "cloud-stone" }));
  actor.send(computerAdded.create({ code: "cloud-stone", computer, photosLeft: 55 }));
  expect(end()).toEqual({
    state: "savingAlbums",
    payload: { computer, photosLeft: 55 },
    told: ["claimComputer", "claimComputer"],
  });
});

test("Home Mac doesn't answer within 30 seconds, and its late answer still counts", () => {
  const clock = VirtualClock();
  const actor = make.create({ clock });
  actor.send(openAddComputer.create());
  actor.send(enterComputerCode.create({ code: "river-lamp" }));
  clock.advance(REACH_COMPUTER_MS);
  const inTime = actor.state.name;
  actor.send(computerAdded.create({ code: "river-lamp", computer, photosLeft: 55 }));
  expect([inTime, actor.state.name]).toEqual(["computerNotReached", "savingAlbums"]);
});

test("Anders closes the sheet while his phone looks for Home Mac, and its yes still counts", () => {
  const actor = make.create({ clock: VirtualClock() });
  actor.send(openAddComputer.create());
  actor.send(enterComputerCode.create({ code: "river-lamp" }));
  actor.send(closeAddComputer.create());
  const closed = actor.state.name;
  actor.send(computerAdded.create({ code: "river-lamp", computer, photosLeft: 55 }));
  expect([closed, actor.state.name]).toEqual(["showingComputers", "savingAlbums"]);
});

test("A late no about the first code doesn't stop the second one", () => {
  const actor = make.create({ clock: VirtualClock() });
  actor.send(openAddComputer.create());
  actor.send(enterComputerCode.create({ code: "river-lamp" }));
  actor.send(closeAddComputer.create());
  actor.send(openAddComputer.create());
  actor.send(enterComputerCode.create({ code: "cloud-stone" }));
  actor.send(codeWasTooOld.create({ code: "river-lamp" }));
  const waiting = actor.state.name;
  actor.send(computerAdded.create({ code: "cloud-stone", computer, photosLeft: 55 }));
  expect([waiting, actor.state.name]).toEqual(["reachingComputer", "savingAlbums"]);
});

test("Somebody starts Home Mac over, and it goes from Anders's list", () => {
  const actor = make.create({ clock: VirtualClock() });
  actor.send(openAddComputer.create());
  actor.send(enterComputerCode.create({ code: "river-lamp" }));
  actor.send(computerAdded.create({ code: "river-lamp", computer, photosLeft: 55 }));
  actor.send(computerIsGone.create());
  expect(actor.state.name).toBe("showingComputers");
});

test("A yes for a code Anders sent before the newest one doesn't add the computer", () => {
  const actor = make.create({ clock: VirtualClock() });
  actor.send(openAddComputer.create());
  actor.send(enterComputerCode.create({ code: "river-lamp" }));
  actor.send(closeAddComputer.create());
  actor.send(openAddComputer.create());
  actor.send(enterComputerCode.create({ code: "cloud-stone" }));
  actor.send(computerAdded.create({ code: "river-lamp", computer, photosLeft: 55 }));
  expect(actor.state.name).toBe("reachingComputer");
});

test("Home Mac has nothing left to save when it is added, and every album is saved at once", () => {
  const actor = make.create({ clock: VirtualClock() });
  actor.send(openAddComputer.create());
  actor.send(enterComputerCode.create({ code: "river-lamp" }));
  actor.send(computerAdded.create({ code: "river-lamp", computer, photosLeft: 0 }));
  expect(actor.state.name).toBe("everyAlbumSaved");
});
