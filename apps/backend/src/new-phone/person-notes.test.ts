import { expect, it } from "vite-plus/test";
import type { MembershipNote } from "../albums/membership-note";
import { earlierDrivesOf, noteOfPerson } from "./person-notes";

const LOST = "lost";
const FRESH = "fresh";
const phones = [LOST, FRESH];

function note(identity: string, state: "in" | "out"): MembershipNote {
  const signed = { publicKey: "", signature: "" };
  return { version: 1, album: "album", identity, state, counter: 1, at: 0, ...signed };
}

it("an in for any phone counts over the out of another one", () => {
  const out = note(LOST, "out");
  const back = note(FRESH, "in");
  expect(noteOfPerson({ [LOST]: out, [FRESH]: back }, { phones })).toBe(back);
  expect(noteOfPerson({ [LOST]: out }, { phones })).toBe(out);
  expect(noteOfPerson({ [LOST]: out, [FRESH]: note(FRESH, "out") }, { phones })).toBe(out);
  expect(noteOfPerson({ other: note("other", "in") }, { phones })).toBeUndefined();
});

it("the earlier drives are those of the person's other phones", () => {
  const removed = [
    { key: "a", identity: LOST },
    { key: "b", identity: FRESH },
    { key: "c", identity: "other" },
    { key: "d" },
  ];
  const personOf = (identity: string) => (phones.includes(identity) ? LOST : identity);
  expect(earlierDrivesOf(removed, { phone: FRESH, personOf })).toEqual([
    { key: "a", identity: LOST },
  ]);
});
