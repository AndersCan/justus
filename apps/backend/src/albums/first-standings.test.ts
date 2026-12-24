import { describe, expect, it } from "vite-plus/test";
import { firstStandings, type StandingRecord } from "./first-standings";
import type { MembershipNote } from "./membership-note";
import type { Standing } from "./person-in-album-machine";

const ANA = "a1".repeat(32);
const BEN = "b2".repeat(32);
const DRIVE = "d4".repeat(32);

interface NoteOptions {
  state: "in" | "out";
  counter: number;
}

function noteOf(options: NoteOptions): MembershipNote {
  return {
    version: 1,
    album: "c3".repeat(32),
    identity: ANA,
    state: options.state,
    counter: options.counter,
    at: 0,
    publicKey: "e5".repeat(32),
    signature: "f6".repeat(64),
  };
}

type Row = [string, StandingRecord, Standing | undefined];

const REMOVED_0: Standing = { name: "removed", counter: 0, wasListed: false };

describe("firstStandings, one rule per row", () => {
  it.each<Row>([
    [
      "1: newest note out",
      { role: "member", notes: { [ANA]: noteOf({ state: "out", counter: 3 }) } },
      { name: "removed", counter: 3, wasListed: false },
    ],
    [
      "2: creator removed, no in note",
      { role: "creator", removals: { [ANA]: { name: "Ana" } } },
      REMOVED_0,
    ],
    [
      "2: creator removed with in note cut short",
      {
        role: "creator",
        removals: { [ANA]: {} },
        notes: { [ANA]: noteOf({ state: "in", counter: 2 }) },
      },
      { name: "removing", counter: 2, wasListed: false },
    ],
    [
      "3: holder, no note",
      { role: "member", holders: { [DRIVE]: ANA } },
      { name: "inAlbum", counter: 0, wasListed: true },
    ],
    [
      "3: holder with in note",
      {
        role: "member",
        holders: { [DRIVE]: ANA },
        notes: { [ANA]: noteOf({ state: "in", counter: 4 }) },
      },
      { name: "inAlbum", counter: 4, wasListed: true },
    ],
    [
      "4: creator accepted",
      { role: "creator", answers: { [ANA]: "accepted" } },
      { name: "inAlbum", counter: 0, wasListed: true },
    ],
    [
      "4: moving to new drives",
      { role: "member", moving: { [ANA]: { key: DRIVE } } },
      { name: "inAlbum", counter: 0, wasListed: false },
    ],
    [
      "5: in note only",
      { role: "member", notes: { [ANA]: noteOf({ state: "in", counter: 2 }) } },
      { name: "inAlbum", counter: 2, wasListed: false },
    ],
    [
      "6: member answers are not read",
      { role: "member", answers: { [ANA]: "accepted" } },
      undefined,
    ],
    ["6: creator declined", { role: "creator", answers: { [ANA]: "declined" } }, undefined],
    ["6: member removals are not read", { role: "member", removals: { [ANA]: {} } }, undefined],
  ])("rule %s", (_name, record, expected) => {
    const result = firstStandings(record);
    expect(result[ANA]).toEqual(expected);
    expect(Object.keys(result)).toEqual(expected ? [ANA] : []);
  });
});

describe("firstStandings, precedence between two rules", () => {
  it.each<Row>([
    [
      "1 beats 3",
      {
        role: "member",
        holders: { [DRIVE]: ANA },
        notes: { [ANA]: noteOf({ state: "out", counter: 3 }) },
      },
      { name: "removed", counter: 3, wasListed: false },
    ],
    [
      "1 beats 2",
      {
        role: "creator",
        removals: { [ANA]: {} },
        notes: { [ANA]: noteOf({ state: "out", counter: 2 }) },
      },
      { name: "removed", counter: 2, wasListed: false },
    ],
    [
      "2 beats 4",
      { role: "creator", removals: { [ANA]: {} }, answers: { [ANA]: "accepted" } },
      REMOVED_0,
    ],
    [
      "2 with in note beats 3",
      {
        role: "creator",
        removals: { [ANA]: {} },
        holders: { [DRIVE]: ANA },
        notes: { [ANA]: noteOf({ state: "in", counter: 2 }) },
      },
      { name: "removing", counter: 2, wasListed: false },
    ],
    [
      "3 beats 4",
      { role: "creator", holders: { [DRIVE]: ANA }, answers: { [ANA]: "accepted" } },
      { name: "inAlbum", counter: 0, wasListed: true },
    ],
    [
      "3 beats 5",
      {
        role: "member",
        holders: { [DRIVE]: ANA },
        notes: { [ANA]: noteOf({ state: "in", counter: 2 }) },
      },
      { name: "inAlbum", counter: 2, wasListed: true },
    ],
    [
      "4 beats 5",
      {
        role: "creator",
        answers: { [ANA]: "accepted" },
        notes: { [ANA]: noteOf({ state: "in", counter: 2 }) },
      },
      { name: "inAlbum", counter: 2, wasListed: true },
    ],
  ])("%s", (_name, record, expected) => {
    expect(firstStandings(record)[ANA]).toEqual(expected);
  });
});

describe("firstStandings, a record with several people", () => {
  it("keys each identity and leaves out the unknown", () => {
    const result = firstStandings({
      role: "creator",
      answers: { [BEN]: "accepted", [ANA]: "declined" },
      holders: { [DRIVE]: ANA },
    });
    expect(result).toEqual({
      [BEN]: { name: "inAlbum", counter: 0, wasListed: true },
      [ANA]: { name: "inAlbum", counter: 0, wasListed: true },
    });
  });
});
