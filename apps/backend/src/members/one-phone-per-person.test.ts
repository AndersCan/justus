import { expect, it } from "vite-plus/test";
import { onePhonePerPerson } from "./one-phone-per-person";

/** Ben lost the phone with "ben-old". Nobody knows whose "unread" is. */
const people = new Map([
  ["ada-drive", "ada"],
  ["ben-old", "ben"],
  ["ben-new", "ben"],
]);

interface Options {
  now?: string;
  refused?: string;
}

function options({ now = "ben-new", refused }: Options = {}) {
  return {
    personOf: (key: string) => people.get(key),
    isOfPhoneNow: (key: string) => key === now,
    isRefused: (key: string) => key === refused,
  };
}

function keysOf(entries: { key: string }[]): string[] {
  return entries.map(({ key }) => key);
}

const album = [
  { key: "ada-drive", admin: true },
  { key: "ben-old" },
  { key: "unread" },
  { key: "ben-new" },
];

it("shows a person once, by the phone they have now, where they were", () => {
  expect(keysOf(onePhonePerPerson(album, options()))).toEqual(["ada-drive", "ben-new", "unread"]);
  const before = onePhonePerPerson(album, options({ now: "ben-old" }));
  expect(keysOf(before)).toEqual(["ada-drive", "ben-old", "unread"]);
});

it("leaves out the drive of a phone that was refused", () => {
  const after = onePhonePerPerson(album, options({ now: "ben-old", refused: "ben-new" }));
  expect(keysOf(after)).toEqual(["ada-drive", "ben-old", "unread"]);
});

it("keeps this device's own entry, and the Admin's before any other", () => {
  const own = [{ key: "ben-new" }, { key: "ben-old", self: true }];
  expect(keysOf(onePhonePerPerson(own, options({ refused: "ben-old" })))).toEqual(["ben-old"]);
  const admin = [{ key: "ben-new" }, { key: "ben-old", admin: true }];
  expect(keysOf(onePhonePerPerson(admin, options()))).toEqual(["ben-old"]);
});
