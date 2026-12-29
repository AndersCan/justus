import { expect, it } from "vite-plus/test";
import {
  buildFriendLink,
  friendLinkFromAddress,
  parseFriendLink,
  withoutFriendLinks,
} from "./friend-link";
import { buildInviteLink, parseInviteLink } from "./invite-link";

const link = { secret: "a".repeat(64), owner: "b".repeat(64), name: "Åse & co" };

it("reads the link it builds, also with words around it", () => {
  expect(parseFriendLink(`Add me: ${buildFriendLink(link)} bye`)).toEqual(link);
});

it("reads the form the phone hands over from the join page", () => {
  const params = new URLSearchParams({ f: link.secret, o: link.owner, a: link.name });
  expect(parseFriendLink(`justus://join?${params}`)).toEqual(link);
  expect(friendLinkFromAddress({ pathname: "/join/", search: `?${params}` })).toBe(
    buildFriendLink(link),
  );
});

it("takes no invite link, no damaged one and no other text", () => {
  const invite = `justus://join?i=${link.secret}&o=${link.owner}&n=Garden&a=Tom`;
  const cut = buildFriendLink(link).slice(0, 90);
  expect([invite, cut, "hello"].map(parseFriendLink)).toEqual([undefined, undefined, undefined]);
});

it("finds the friend link behind an invite link, and gives the text without friend links", () => {
  const code = "c".repeat(64);
  const invite = buildInviteLink({ code, owner: link.owner, album: "Garden", ownerName: "Tom" });
  const text = `${invite}\n${buildFriendLink(link)} ${buildFriendLink(link)}`;
  expect(parseFriendLink(text)).toEqual(link);
  expect(withoutFriendLinks(text)).toBe(invite);
});

it("reads a long text full of half links in time", () => {
  const text = "https://anderscan.github.io/justus/join?".repeat(20_000);
  expect(parseFriendLink(text)).toBeUndefined();
  expect(parseFriendLink(`${text} ${buildFriendLink(link)}`)).toEqual(link);
});

it("is no invite link to the invite reader, so the two are never mixed up", () => {
  expect(parseInviteLink(buildFriendLink(link)).kind).toBe("garbled");
});

it("keeps the name whole when text follows the link at once, and allows a query before the #", () => {
  const address = buildFriendLink(link);
  expect(parseFriendLink(`(${address}).`)).toEqual(link);
  expect(parseFriendLink(address.replace("#", "?fbclid=x#"))).toEqual(link);
});
