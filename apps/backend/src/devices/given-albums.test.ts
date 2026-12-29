import { expect, it } from "vite-plus/test";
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
