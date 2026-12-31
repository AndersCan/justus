import type { ComputersSummary, OwnComputer } from "@justus/core";
import { recordRuns } from "@mantaq/inspect/record";
import { expect, test } from "vite-plus/test";
import {
  activityRead,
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

const anders = { identity: "0a".repeat(32), name: "Anders", isShutOut: false };

/** Whose Home Mac is, as its own window says after each word of the backend. */
function ownersAfter(...owners: ComputersSummary["owner"][]) {
  const actor = make.create({});
  return owners.map((owner) => {
    actor.send(computersRead.create({ summary: { isComputer: true, computers: [], owner } }));
    return actor.snapshot().context.summary?.owner;
  });
}

test("Home Mac is stolen, and Anders shuts it out from his phone", () => {
  const shutOut = { ...anders, isShutOut: true };
  expect(ownersAfter(anders, shutOut)).toEqual([anders, shutOut]);
});

test("Anders starts Home Mac over after he shut it out, and it shows a new code once it opened again", () => {
  const shutOut = { ...anders, isShutOut: true };
  const startsOver = { ...shutOut, willStartOver: true } as const;
  expect(ownersAfter(shutOut, startsOver, undefined)).toEqual([shutOut, startsOver, undefined]);
});

test("Somebody asks to start Home Mac over by mistake, and keeps everything", () => {
  const startsOver = { ...anders, willStartOver: true } as const;
  expect(ownersAfter(startsOver, anders)).toEqual([startsOver, anders]);
});

test("Home Mac shows Anders what it did, until he removes it", () => {
  const actor = make.create({});
  const activity = {
    isPhoneConnected: true,
    saved: 52,
    sent: { bytes: 0, people: [], others: 0 },
    asked: 0,
    latest: [],
  };
  const summary = { isComputer: true, computers: [], owner: anders };
  actor.send(computersRead.create({ summary }));
  actor.send(activityRead.create({ activity }));
  actor.send(computersRead.create({ summary }));
  expect(actor.snapshot().context).toEqual({ summary, activity });
  actor.send(activityRead.create({}));
  expect(actor.snapshot().context).toEqual({ summary });
});
