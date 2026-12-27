import { expect, it } from "vite-plus/test";
import { changeStaysFor, loadStaysFor, photosStayFor } from "./photos-stay.ts";
import { parseFriendMessage } from "./records.ts";

const BEN = "b".repeat(64);
const CLEO = "c".repeat(64);
const ALBUM = "1".repeat(64);
const PAST = "2".repeat(64);

function discoveryKeyOf(key: string) {
  return key.replaceAll("1", "a").replaceAll("2", "d");
}

it("names only the albums whose photos stay for this person, by every key they had", () => {
  const albums = [
    { shareKey: ALBUM, pastKeys: [PAST], staysFor: [BEN] },
    { shareKey: "3".repeat(64), staysFor: [CLEO] },
    { shareKey: "4".repeat(64) },
  ];
  expect(photosStayFor(albums, { identity: BEN, discoveryKeyOf })).toEqual({
    kind: "photosStay",
    albums: ["a".repeat(64), "d".repeat(64)],
  });
});

it("names no album for somebody who may take everything out, so an earlier word ends", () => {
  const message = photosStayFor([{ shareKey: ALBUM, staysFor: [CLEO] }], {
    identity: BEN,
    discoveryKeyOf,
  });
  expect(parseFriendMessage(message)).toEqual({ kind: "photosStay", albums: [] });
});

it("reads the keys in lower case", () => {
  const sent = { kind: "photosStay", albums: ["A".repeat(64)] };
  expect(parseFriendMessage(sent)).toEqual({ kind: "photosStay", albums: ["a".repeat(64)] });
});

it.each([
  ["no list", { kind: "photosStay" }],
  ["a list with something that is no key", { kind: "photosStay", albums: [ALBUM, "x"] }],
  ["a list that is too long", { kind: "photosStay", albums: Array(2_201).fill(ALBUM) }],
])("refuses %s, so what was heard before still holds", (_what, sent) => {
  expect(parseFriendMessage(sent)).toBeUndefined();
});

it("adds a person once and takes them off again", () => {
  const one = changeStaysFor(undefined, { identity: CLEO, isAllowed: false });
  const two = changeStaysFor(one, { identity: BEN, isAllowed: false });
  expect(two).toEqual([BEN, CLEO]);
  expect(changeStaysFor(two, { identity: BEN, isAllowed: false })).toEqual([BEN, CLEO]);
  expect(changeStaysFor(two, { identity: BEN, isAllowed: true })).toEqual([CLEO]);
  expect(changeStaysFor([CLEO], { identity: CLEO, isAllowed: true })).toBeUndefined();
});

it("loads the saved list without what is no identity, and none for an empty one", () => {
  expect(loadStaysFor([CLEO, 1, "x", BEN, CLEO])).toEqual([BEN, CLEO]);
  expect([loadStaysFor([]), loadStaysFor("x"), loadStaysFor(undefined)]).toEqual([
    undefined,
    undefined,
    undefined,
  ]);
});
