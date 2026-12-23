import { execFileSync } from "node:child_process";
import { describe, expect, it } from "vite-plus/test";
import { firstStandings, type StandingRecord } from "./first-standings";
import type { MembershipNote } from "./membership-note";
import type { Standing } from "./person-in-album-machine";

const FIXTURES = new URL("../../test/fixtures/v0.6.0/", import.meta.url).pathname;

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

/** The justus.json of one fixture, read from its tarball without writing anything to disk. */
function savedFile(name: string): unknown {
  const text = execFileSync("tar", ["-xzOf", `${FIXTURES}${name}.tar.gz`, "justus.json"], {
    encoding: "utf8",
  });
  return JSON.parse(text);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** The saved albums in a justus.json, as the record the rules read. */
function savedRecords(file: unknown): StandingRecord[] {
  if (!isRecord(file) || !Array.isArray(file.folders)) return [];
  const folders: unknown[] = file.folders;
  return folders.flatMap((folder): StandingRecord[] => {
    if (!isRecord(folder) || typeof folder.role !== "string") return [];
    const answers: Record<string, "accepted" | "declined"> = {};
    const saved = isRecord(folder.answers) ? folder.answers : {};
    for (const [identity, answer] of Object.entries(saved)) {
      if (answer === "accepted" || answer === "declined") answers[identity] = answer;
    }
    const removals = isRecord(folder.removals) ? folder.removals : {};
    return [{ role: folder.role, answers, removals }];
  });
}

describe("firstStandings on the saved albums of the v0.6.0 fixtures", () => {
  // Identities are the keys the fixture files hold. Which person a key is comes from
  // the order the Admin accepted them in (Ben first, as the test that made them did)
  // and, for removed-ada, from the Remove naming Ben. No file names the others.
  const NORMAL_BEN = "8850f3f7cc1c01c470a0b7d079c6f3d7389ba6052e6228b1f2f43a1f83ec4b44";
  const NORMAL_CY = "2db1376b6d4d05aee64f3d9c1eaaa6f130e08af8a6d74c40c45784e7ab43fa51";
  const REMOVED_BEN = "9e9acf1af7197a3880eaf4aa0688419fc0bde49b425abd6170e83912864961b2";
  const REMOVED_CY = "c4e2f8839955671dd1b5f0f959584610c7b2e43e62dc5e5dffaaf028195a48fc";
  const LEFT_BEN = "a9b95793b51c12061ca6f8db630a7b1df8a3404444973b9008fdced61c26149c";
  const LEFT_CY = "f93936fd9d93aec53abbdd559f32b6af5e92cfe3526e108af347338eab24fde4";
  const ACCEPTED: Standing = { name: "inAlbum", counter: 0, wasListed: true };

  it.each<[string, Record<string, Standing>]>([
    // Ada created it; Ben and Cy were let in, and both answers are still there.
    ["normal-ada", { [NORMAL_BEN]: ACCEPTED, [NORMAL_CY]: ACCEPTED }],
    // Ben and Cy are members: their own record names nobody else.
    ["normal-ben", {}],
    ["normal-cy", {}],
    // Ada removed Ben; Cy's accepted answer stays.
    ["removed-ada", { [REMOVED_BEN]: REMOVED_0, [REMOVED_CY]: ACCEPTED }],
    ["removed-ben", {}],
    ["removed-cy", {}],
    // Cy left while Ada was off: her phone cannot know before it reads the lists and Cy's note.
    ["left-ada", { [LEFT_BEN]: ACCEPTED, [LEFT_CY]: ACCEPTED }],
    ["deleted-cy", {}],
  ])("%s", (name, expected) => {
    const records = savedRecords(savedFile(name));
    expect(records.map((record) => firstStandings(record))).toEqual([expected]);
  });
});
