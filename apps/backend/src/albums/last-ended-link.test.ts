import { expect, test } from "vite-plus/test";
import type { Role } from "@justus/core";
import type { LinkTime } from "../membership/records";
import { albumSummary } from "./albums";

const DAY = 86_400_000;
const NOW = Date.now();
const OLD_CODE = "a".repeat(64);
const CODE = "b".repeat(64);

interface AlbumOptions {
  links?: LinkTime[];
  role?: Role;
  retiredWhy?: "turnedOff" | "replaced";
}

function lastEndedOf(options: AlbumOptions) {
  const { links, role = "creator", retiredWhy } = options;
  const retired = retiredWhy && {
    retiredInvites: [OLD_CODE],
    retiredWhy: { [OLD_CODE]: retiredWhy },
  };
  const record = {
    id: "f1",
    name: "Trip",
    role,
    shareKey: "s",
    createdAt: NOW - 30 * DAY,
    invite: { code: CODE, links },
    ...retired,
  };
  const album = { record, selfDrive: { key: "k" }, memberDrives: new Map(), viewers: {} };
  return albumSummary(album, { ownIdentity: "me" }).invite?.lastEnded;
}

const ranOut = { from: NOW - 3 * DAY, to: NOW - 2 * DAY };
const turnedOff = { from: NOW - 3 * DAY, to: NOW + DAY, ended: NOW - DAY };

test("the link that stopped last counts, turned off or run out", () => {
  expect(lastEndedOf({ links: [turnedOff, ranOut] })).toEqual({
    why: "turnedOff",
    endsAt: turnedOff.to,
  });
  const later = { from: NOW - 2 * DAY, to: NOW - 1000 };
  expect(lastEndedOf({ links: [turnedOff, later] })).toEqual({ why: "ranOut", endsAt: later.to });
});

test("a link that works, or that an earlier Admin made, does not count", () => {
  const works = { from: NOW, to: NOW + DAY };
  expect(lastEndedOf({ links: [works, { ...turnedOff, by: "Maya" }] })).toBeUndefined();
});

test("turning off all links counts until a link of the new code ended; a replaced code does not", () => {
  expect(lastEndedOf({ retiredWhy: "turnedOff" })).toEqual({ why: "turnedOff" });
  expect(lastEndedOf({ retiredWhy: "turnedOff", links: [ranOut] })?.why).toBe("ranOut");
  expect(lastEndedOf({ retiredWhy: "replaced" })).toBeUndefined();
});

test("only the Admin's phone gets it", () => {
  expect(lastEndedOf({ role: "member", links: [ranOut] })).toBeUndefined();
});
