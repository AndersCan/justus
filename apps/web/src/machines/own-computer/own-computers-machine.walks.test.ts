import type { ComputersSummary, OwnComputer } from "@justus/core";
import { recordRuns } from "@mantaq/inspect/record";
import { expect, test } from "vite-plus/test";
import {
  closeComputer,
  computerIn,
  computersRead,
  openComputer,
  ownComputersMachine,
} from "./own-computers-machine";

const make = recordRuns(ownComputersMachine);
const identity = "0c".repeat(32);

function homeMac(photosLeft: number): OwnComputer {
  return { identity, name: "Home Mac", isOnline: true, saves: { photosLeft, albumsLeft: 0 } };
}

function has(...computers: OwnComputer[]): ComputersSummary {
  return { isComputer: false, computers };
}

/** Anders opens Home Mac in the list. */
function opened() {
  const actor = make.create({});
  actor.send(computersRead.create({ summary: has(homeMac(42)) }));
  actor.send(openComputer.create({ identity }));
  return actor;
}

/** What the sheet draws. */
function shown(actor: ReturnType<typeof opened>) {
  const { context } = actor.snapshot();
  return actor.state.name === "showingComputer" ? computerIn(context, { identity }) : undefined;
}

test("Anders opens Home Mac and sees it save his photos", () => {
  const actor = opened();
  expect(shown(actor)).toEqual(homeMac(42));
  actor.send(computersRead.create({ summary: has(homeMac(0)) }));
  expect(shown(actor)).toEqual(homeMac(0));
  actor.send(closeComputer.create());
  expect(actor.state.name).toBe("listingComputers");
});

test("Anders removes Home Mac, and its sheet closes", () => {
  const actor = opened();
  actor.send(computersRead.create({ summary: has() }));
  expect(actor.state.name).toBe("listingComputers");
});

test("Home Mac is gone from the list before Anders's tap arrives", () => {
  const actor = make.create({});
  actor.send(openComputer.create({ identity }));
  expect(actor.state.name).toBe("listingComputers");
});
