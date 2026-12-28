import { expect, it } from "vite-plus/test";
import {
  acceptLink,
  type FriendLinks,
  MAX_ACCEPTS,
  MAX_LINKS_OFF,
  MAX_TOPICS_PER_FRIEND,
  meetFriend,
  NO_FRIEND_LINKS,
  renewLink,
  settleAccept,
} from "./friend-links";

function key(at: number): string {
  return at.toString(16).padStart(64, "0");
}

function accepting(links: FriendLinks, at: number): FriendLinks | undefined {
  return acceptLink(links, { secret: key(at), owner: key(0), name: "Ben" });
}

function fullOfAccepts(): FriendLinks {
  let links = NO_FRIEND_LINKS;
  for (let at = 0; at < MAX_ACCEPTS; at += 1) links = accepting(links, at) ?? links;
  return links;
}

it("no more accepts wait at once than the cap, and none that waits is lost to a new one", () => {
  const full = fullOfAccepts();
  expect(full.accepted).toHaveLength(MAX_ACCEPTS);
  expect(accepting(full, MAX_ACCEPTS)).toBeUndefined();
  expect(accepting(full, 7)?.accepted).toHaveLength(MAX_ACCEPTS);
});

it("an accept that was answered makes way for a new one", () => {
  const answered = settleAccept(fullOfAccepts(), { secret: key(7), state: "linkOff" });
  const secrets = accepting(answered, MAX_ACCEPTS)?.accepted.map(({ secret }) => secret);
  expect(secrets).toHaveLength(MAX_ACCEPTS);
  expect(secrets).not.toContain(key(7));
  expect(secrets).toContain(key(MAX_ACCEPTS));
});

it("the phone meets a friend on the newest topics only", () => {
  const identity = key(1);
  let links = NO_FRIEND_LINKS;
  for (const at of [2, 3, 4, 3]) links = meetFriend(links, { identity, topic: key(at) });
  expect(links.meetings[identity]).toEqual([key(3), key(4)]);
  expect(MAX_TOPICS_PER_FRIEND).toBe(2);
});

it("only the links turned off last are kept", () => {
  let links = NO_FRIEND_LINKS;
  const last = MAX_LINKS_OFF + 5;
  for (let at = 0; at <= last; at += 1) links = renewLink(links, { secret: key(at), now: at });
  expect(links.link?.secret).toBe(key(last));
  expect(links.off).toHaveLength(MAX_LINKS_OFF);
  expect(links.off[0]).toEqual({ secret: key(last - 1), at: last });
});
