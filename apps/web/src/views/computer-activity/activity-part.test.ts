// @vitest-environment happy-dom
import type { ActivityItem, ComputerActivity } from "@justus/core";
import { render } from "lit-html";
import { expect, test } from "vite-plus/test";
import type { ComputerOwner } from "../own-computers/computer-code-part";
import { activityList, itemText, sentToText, whenText } from "./activity-part";
import { clockTime } from "../../utils/time";
import { copy } from "../../copy/copy";
import { ownComputersActor } from "../../machines/own-computer/own-computers";
import { computersRead } from "../../machines/own-computer/own-computers-machine";
import { videoSize } from "../../utils/video-words";

const NOW = new Date(2026, 11, 31, 15, 0).getTime();
const BEN: ComputerOwner = { identity: "a".repeat(64), name: "Ben", isShutOut: false };
const UNNAMED: ComputerOwner = { identity: "a".repeat(64), name: "", isShutOut: false };
const QUIET: ComputerActivity = {
  isPhoneConnected: true,
  saved: 0,
  sent: { bytes: 0, people: [], others: 0 },
  asked: 0,
  latest: [],
};

/** The rendered text of an item sentence. */
function sentence(item: ActivityItem): string {
  const host = document.createElement("div");
  render(itemText(item), host);
  return host.textContent ?? "";
}

/** The rendered activity list, in a host of its own. */
function listOf(activity: ComputerActivity, owner: ComputerOwner = BEN): HTMLElement {
  const host = document.createElement("div");
  render(activityList(activity, { owner }), host);
  return host;
}

interface TextsOfOptions {
  selector: string;
}

/** The text of each element matching a selector, in order. */
function textsOf(host: HTMLElement, options: TextsOfOptions): string[] {
  return [...host.querySelectorAll(options.selector)].map((element) =>
    (element.textContent ?? "").trim(),
  );
}

test("one name is written alone", () => {
  expect(sentToText({ bytes: 1, people: ["Ada"], others: 0 })).toBe("Ada");
});

test("two or three names are joined with and", () => {
  expect(sentToText({ bytes: 1, people: ["Ada", "Ben"], others: 0 })).toBe("Ada and Ben");
  expect(sentToText({ bytes: 1, people: ["Ada", "Ben", "Cleo"], others: 0 })).toBe(
    "Ada, Ben and Cleo",
  );
});

test("more than three names show the first two and count the rest", () => {
  const people = ["Ada", "Ben", "Cleo", "Dan"];
  expect(sentToText({ bytes: 1, people, others: 0 })).toBe("Ada, Ben and 2 others");
});

test("names beside others show the first name and count the others", () => {
  expect(sentToText({ bytes: 1, people: ["Ada"], others: 1 })).toBe("Ada and 1 other");
});

test("no names show somebody for one and people for more", () => {
  expect(sentToText({ bytes: 1, people: [], others: 1 })).toBe("somebody");
  expect(sentToText({ bytes: 1, people: [], others: 2 })).toBe("2 people");
});

test("a time on the day of now, the day before, or earlier is worded by its day", () => {
  const time = clockTime(NOW);
  expect(whenText(NOW, { now: NOW })).toBe(`Today, ${time}`);
  expect(whenText(NOW - 24 * 3_600_000, { now: NOW })).toBe(`Yesterday, ${time}`);
  const older = new Date(2026, 11, 28, 9, 5).getTime();
  expect(whenText(older, { now: NOW })).toBe(`28 Dec, ${clockTime(older)}`);
});

test("a saved item without an album says how many were saved", () => {
  expect(sentence({ at: NOW, kind: "saved", count: 3 })).toBe("Saved 3 photos and videos");
});

test("a sent item names the person and the size", () => {
  const sent: ActivityItem = { at: NOW, kind: "sent", bytes: 8_000_000, person: "Ada" };
  expect(sentence(sent)).toBe("Sent 8.0 MB to Ada");
});

test("an asked item with no name says somebody wanted to join the album", () => {
  const asked: ActivityItem = { at: NOW, kind: "asked", album: "Garden" };
  expect(sentence(asked)).toBe("Somebody wanted to join Garden");
});

test("the phone line says the owner's phone is connected, or not", () => {
  expect(textsOf(listOf(QUIET), { selector: "p" })).toEqual(["Ben's phone is connected"]);
  const away = { ...QUIET, isPhoneConnected: false };
  expect(textsOf(listOf(away), { selector: "p" })).toEqual(["Ben's phone isn't connected"]);
});

test("an owner without a name is said as the phone that added this computer", () => {
  expect(textsOf(listOf(QUIET, UNNAMED), { selector: "p" })).toEqual(["The phone is connected"]);
});

test("photos and free space are rows with their numbers", () => {
  const host = listOf({ ...QUIET, photos: 340, freeBytes: 212_000_000_000 });
  expect(textsOf(host, { selector: "dt" })).toEqual([
    copy("computer_activity.photos_here", { here: copy("storage.this_phone") }),
    "Free space",
  ]);
  expect(textsOf(host, { selector: "dd" })).toEqual(["340", videoSize(212_000_000_000)]);
});

test("on a computer the photos row says this computer", () => {
  const before = ownComputersActor.snapshot().context.summary;
  ownComputersActor.send(computersRead.create({ summary: { isComputer: true, computers: [] } }));
  try {
    const host = listOf({ ...QUIET, photos: 340 });
    expect(textsOf(host, { selector: "dt" })).toEqual([
      copy("computer_activity.photos_here", { here: copy("storage.this_computer") }),
    ]);
  } finally {
    ownComputersActor.send(
      computersRead.create({ summary: before ?? { isComputer: false, computers: [] } }),
    );
  }
});

test("the totals heading is the start date when it is known, else the last 30 days", () => {
  const since = new Date(2026, 11, 10).getTime();
  expect(textsOf(listOf({ ...QUIET, saved: 52, since }), { selector: "h2" })).toEqual([
    "Since December 10, 2026",
  ]);
  expect(textsOf(listOf({ ...QUIET, saved: 52 }), { selector: "h2" })).toEqual(["Last 30 days"]);
});

test("a total of zero has no row", () => {
  const host = listOf({ ...QUIET, saved: 52, asked: 0 });
  expect(textsOf(host, { selector: "dd" })).toEqual(["52"]);
});

test("with no totals and no latest things there is no heading at all", () => {
  expect(textsOf(listOf(QUIET), { selector: "h2" })).toEqual([]);
});

test("a request to join in Latest shows its time and the words, nothing more", () => {
  const asked: ActivityItem = { at: NOW, kind: "asked", album: "Garden", person: "Dan" };
  const saved: ActivityItem = { at: NOW, kind: "saved", album: "Garden", count: 2 };
  const did = { ...QUIET, latest: [asked, saved] };
  const time = whenText(NOW, { now: Date.now() });
  const selector = "li p:first-child";
  expect(textsOf(listOf(did), { selector })).toEqual([time, time]);
  expect(textsOf(listOf(did, UNNAMED), { selector })).toEqual([time, time]);
  expect(textsOf(listOf(did), { selector: "li p:last-child" })).toEqual([
    "Dan wanted to join Garden",
    "Saved 2 photos and videos from Garden",
  ]);
});
