import { expect, test } from "vite-plus/test";
import { buildComputerLink, buildNewPhoneLink } from "@justus/core";
import { computerLinkFromAddress, parseComputerLink, parseNewPhoneLink } from "./computer-link";
import { buildFriendLink, parseFriendLink } from "./friend-link";
import { parseInviteLink } from "./invite-link";

const code = { secret: "c0".repeat(32), computer: "0c".repeat(32), name: "Home Mac & co" };
const friendLink = buildFriendLink({ secret: code.secret, owner: code.computer, name: "Kari" });

test("the link holds the code and is found in other text", () => {
  const link = buildComputerLink(code);
  expect(parseComputerLink(`On my computer: (${link}).`)).toEqual(code);
});

test("a long text full of half links is read in time", () => {
  const text = "https://anderscan.github.io/justus/join?".repeat(20_000);
  expect(parseComputerLink(`${text} ${buildComputerLink(code)}`)).toEqual(code);
});

test("both forms the hosts open are read", () => {
  const params = new URLSearchParams({ c: code.secret, m: code.computer, n: code.name });
  expect(parseComputerLink(`justus://join?${params}`)).toEqual(code);
  expect(computerLinkFromAddress({ pathname: "/join/", search: `?${params}` })).toBe(
    buildComputerLink(code),
  );
});

test("a cut link, a friend link and plain text are no computer", () => {
  const cut = buildComputerLink(code).slice(0, 90);
  expect([cut, friendLink, "hello", ""].map(parseComputerLink)).toEqual([
    undefined,
    undefined,
    undefined,
    undefined,
  ]);
});

test("the new-phone link is found in other text and in the justus:// form", () => {
  const link = buildNewPhoneLink(code);
  expect(parseNewPhoneLink(`On my new phone: (${link}).`)).toEqual(code);
  const params = new URLSearchParams({ b: code.secret, m: code.computer, n: code.name });
  expect(parseNewPhoneLink(`justus://join?${params}`)).toEqual(code);
});

test("the new-phone address of the join page is read to its link", () => {
  const params = new URLSearchParams({ b: code.secret, m: code.computer, n: code.name });
  expect(computerLinkFromAddress({ pathname: "/join", search: `?${params}` })).toBe(
    buildNewPhoneLink(code),
  );
});

test("a cut new-phone link is no link", () => {
  const cut = buildNewPhoneLink(code).slice(0, 90);
  expect(parseNewPhoneLink(cut)).toBeUndefined();
});

test("a computer link is not a new-phone link, and the other way round", () => {
  expect(parseNewPhoneLink(buildComputerLink(code))).toBeUndefined();
  expect(parseComputerLink(buildNewPhoneLink(code))).toBeUndefined();
});

test("the link of a computer is no invite and no friend link", () => {
  const link = buildComputerLink(code);
  expect([parseInviteLink(link).kind, parseFriendLink(link)]).toEqual(["garbled", undefined]);
});
