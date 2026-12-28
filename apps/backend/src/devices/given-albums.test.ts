import { expect, it } from "vite-plus/test";
import { MAX_KEPT_FRIENDS } from "../membership/records";
import { NO_GIVEN_ALBUMS, withFriendGone, withFriends } from "./given-albums";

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
