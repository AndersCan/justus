import { expect, it, test } from "vite-plus/test";
import { MAX_KEPT_FRIENDS } from "../membership/records";
import {
  givenAlbumsFromJson,
  givenAlbumsToJson,
  NO_GIVEN_ALBUMS,
  withCount,
  withFriendGone,
  withFriends,
  withGone,
} from "./given-albums";

function people(options: { from: number; count: number }) {
  return Array.from({ length: options.count }, (_, at) => {
    const identity = (options.from + at).toString(16).padStart(64, "0");
    return { identity, name: "Friend" };
  });
}

it("keeps no more friends than the cap, however many the phone names over time", () => {
  const first = people({ from: 0, count: MAX_KEPT_FRIENDS });
  const next = people({ from: MAX_KEPT_FRIENDS, count: 10 });
  const full = withFriends(NO_GIVEN_ALBUMS, { friends: first, removed: [] });
  expect(full.friends).toHaveLength(MAX_KEPT_FRIENDS);
  const { friends } = withFriends(full, { friends: next, removed: [] });
  expect(friends).toEqual([...first.slice(10), ...next]);
});

it("keeps no more of those who are gone than the cap", () => {
  const all = people({ from: 0, count: MAX_KEPT_FRIENDS + 1 }).map(({ identity }) => identity);
  const full = { ...NO_GIVEN_ALBUMS, friendsGone: all.slice(0, -1) };
  const { friendsGone } = withFriendGone(full, { identity: all.at(-1) ?? "" });
  expect(friendsGone).toEqual(all.slice(1));
});

it("keeps how many originals a computer does not fetch again, until the album is gone", () => {
  const counted = withCount(NO_GIVEN_ALBUMS, {
    computer: "mac",
    id: "a",
    photosLeft: 0,
    notKept: 3,
  });
  const expected = {
    ...NO_GIVEN_ALBUMS,
    photosLeft: { mac: { a: 0 } },
    notKept: { mac: { a: 3 } },
  };
  expect(givenAlbumsFromJson(givenAlbumsToJson(counted))).toEqual(expected);
  expect(withGone(counted, { id: "a", shareKey: "b" }).notKept).toEqual({ mac: {} });
});

it("reads a file from before it had that number", () => {
  const { notKept: _new, ...before } = NO_GIVEN_ALBUMS;
  expect(givenAlbumsFromJson({ version: 1, ...before })).toEqual(NO_GIVEN_ALBUMS);
});

const DRIVE = "ab".repeat(32);
const READ = { drive: DRIVE, length: 2 };

it("returns the same albums when a computer repeats what it said last", () => {
  const counted = withCount(NO_GIVEN_ALBUMS, {
    computer: "mac",
    id: "a",
    photosLeft: 1,
    notKept: 2,
    readTo: READ,
  });
  expect(
    withCount(counted, { computer: "mac", id: "a", photosLeft: 1, notKept: 2, readTo: READ }),
  ).toBe(counted);
});

it("puts a changed album last among the albums of its computer", () => {
  const both = withCount(withCount(NO_GIVEN_ALBUMS, { computer: "mac", id: "a", photosLeft: 1 }), {
    computer: "mac",
    id: "b",
    photosLeft: 2,
  });
  const changed = withCount(both, { computer: "mac", id: "a", photosLeft: 0 });
  expect(Object.keys(changed.photosLeft.mac ?? {})).toEqual(["b", "a"]);
  expect(changed.photosLeft).toEqual({ mac: { b: 2, a: 0 } });
});

it("names no notKept or readTo of an album that the message leaves unset", () => {
  const counted = withCount(NO_GIVEN_ALBUMS, {
    computer: "mac",
    id: "a",
    photosLeft: 0,
    notKept: 3,
    readTo: READ,
  });
  const said = withCount(counted, { computer: "mac", id: "a", photosLeft: 0 });
  expect({ notKept: said.notKept, readTo: said.readTo }).toEqual({
    notKept: { mac: {} },
    readTo: { mac: {} },
  });
});

it("leaves other albums and other computers as they are", () => {
  const laptop = withCount(NO_GIVEN_ALBUMS, {
    computer: "pc",
    id: "a",
    photosLeft: 5,
    notKept: 1,
    readTo: READ,
  });
  const withB = withCount(laptop, { computer: "mac", id: "b", photosLeft: 4 });
  const counted = withCount(withB, { computer: "mac", id: "a", photosLeft: 0, notKept: 2 });
  expect({
    photosLeft: counted.photosLeft,
    notKept: counted.notKept,
    readTo: counted.readTo,
  }).toEqual({
    photosLeft: { pc: { a: 5 }, mac: { b: 4, a: 0 } },
    notKept: { pc: { a: 1 }, mac: { a: 2 } },
    readTo: { pc: { a: READ } },
  });
});

it("keeps readTo through a save and a load", () => {
  const counted = withCount(NO_GIVEN_ALBUMS, {
    computer: "mac",
    id: "a",
    photosLeft: 0,
    notKept: 3,
    readTo: READ,
  });
  expect(givenAlbumsFromJson(givenAlbumsToJson(counted))).toEqual(counted);
});

it("takes the album out of readTo when it is gone", () => {
  const counted = withCount(NO_GIVEN_ALBUMS, {
    computer: "mac",
    id: "a",
    photosLeft: 0,
    readTo: READ,
  });
  expect(withGone(counted, { id: "a", shareKey: "b" }).readTo).toEqual({ mac: {} });
});

it("reads a saved file without readTo as {}", () => {
  const loaded = givenAlbumsFromJson({ version: 1, given: [], gone: [], photosLeft: {} });
  expect(loaded?.readTo).toEqual({});
});

test.each([
  ["a number", 5, {}],
  [
    "a computer whose value is a string",
    { mac: "x", pc: { a: READ } },
    { mac: {}, pc: { a: READ } },
  ],
  [
    "an album whose length is a string",
    { mac: { a: { drive: DRIVE, length: "5" }, b: READ } },
    { mac: { b: READ } },
  ],
])("reads a damaged readTo (%s) with the good entries only", (_name, readTo, expected) => {
  const loaded = givenAlbumsFromJson({
    version: 1,
    given: [],
    gone: [],
    photosLeft: { mac: { a: 1 } },
    readTo,
  });
  expect({ readTo: loaded?.readTo, photosLeft: loaded?.photosLeft }).toEqual({
    readTo: expected,
    photosLeft: { mac: { a: 1 } },
  });
});

it("keeps isOff for the computer and album it is said for", () => {
  const off = withCount(NO_GIVEN_ALBUMS, { computer: "mac", id: "a", photosLeft: 0, isOff: true });
  expect(off.off).toEqual({ mac: { a: true } });
  expect(givenAlbumsFromJson(givenAlbumsToJson(off))).toEqual(off);
});

it("clears isOff when a later count for the album does not say it", () => {
  const off = withCount(NO_GIVEN_ALBUMS, { computer: "mac", id: "a", photosLeft: 0, isOff: true });
  const switchedOn = withCount(off, { computer: "mac", id: "a", photosLeft: 0 });
  expect(switchedOn.off).toEqual({ mac: {} });
});

it("returns the same albums when an off album is counted again", () => {
  const counted = withCount(NO_GIVEN_ALBUMS, {
    computer: "mac",
    id: "a",
    photosLeft: 0,
    isOff: true,
  });
  expect(withCount(counted, { computer: "mac", id: "a", photosLeft: 0, isOff: true })).toBe(
    counted,
  );
});

it("takes isOff out when the album is gone", () => {
  const off = withCount(NO_GIVEN_ALBUMS, { computer: "mac", id: "a", photosLeft: 0, isOff: true });
  expect(withGone(off, { id: "a", shareKey: "b" }).off).toEqual({ mac: {} });
});

it("reads a saved file without off as {}", () => {
  const loaded = givenAlbumsFromJson({ version: 1, given: [], gone: [], photosLeft: {} });
  expect(loaded?.off).toEqual({});
});

test.each([
  ["a computer whose albums are a damaged object", { a: { x: "yes" } }, { a: {} }],
  ["a number", 3, {}],
])("reads a damaged off (%s) with the good entries only", (_name, off, expected) => {
  const loaded = givenAlbumsFromJson({
    version: 1,
    given: [],
    gone: [],
    photosLeft: { mac: { a: 1 } },
    off,
  });
  expect(loaded?.off).toEqual(expected);
});
