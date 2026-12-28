import { describe, expect, it } from "vite-plus/test";
import { type LostAdmin, parseLostAdmin, peopleOfLostAdmin } from "./lost-admin-drive";

const [BEN = "", CY = "", DAN = ""] = ["b", "c", "d"].map((digit) => digit.repeat(64));
const [BEFORE, LOST_AT, AFTER] = [5, 10, 15];

function entry(key: string, addedAt: number) {
  return { [key]: { key, name: "Name", addedAt } };
}

const lost: LostAdmin = {
  at: LOST_AT,
  before: { members: { ...entry(BEN, 1), ...entry(CY, 1) }, viewers: {}, removed: [] },
};

interface PeopleOptions {
  isAgreed?: true;
  takenOut?: string;
}

/** Who is on which list, by what the drive has now. */
function people(
  now: Partial<Parameters<typeof peopleOfLostAdmin>[0]["now"]>,
  options: PeopleOptions = {},
) {
  const { isAgreed, takenOut } = options;
  const { members, viewers } = peopleOfLostAdmin({
    now: { members: {}, viewers: {}, ...now },
    lost: { ...lost, ...(isAgreed && { isAgreed }) },
    wasTakenOut: (key) => key === takenOut,
  });
  return [Object.keys(members), Object.keys(viewers)];
}

describe("the lists of a lost phone", () => {
  it("lose only whom the Admin signed out before", () => {
    expect(people({ members: entry(BEN, 1) })).toEqual([[BEN, CY], []]);
    expect(people({ members: entry(BEN, 1) }, { takenOut: CY })).toEqual([[BEN], []]);
    expect(people({})).toEqual([[BEN, CY], []]);
  });

  it("get whom it let in before, and others only after its yes", () => {
    const both = { ...entry(BEN, 1), ...entry(CY, 1) };
    expect(people({ members: { ...both, ...entry(DAN, BEFORE) } })).toEqual([[BEN, CY, DAN], []]);
    const late = { members: { ...both, ...entry(DAN, AFTER) } };
    expect(people(late)).toEqual([[BEN, CY], []]);
    expect(people(late, { isAgreed: true })).toEqual([[BEN, CY, DAN], []]);
  });

  it("keep everybody's role until its yes", () => {
    const now = { members: entry(CY, 1), viewers: entry(BEN, 1) };
    expect(people(now)).toEqual([[BEN, CY], []]);
    expect(people(now, { isAgreed: true })).toEqual([[CY], [BEN]]);
  });
});

describe("parseLostAdmin", () => {
  it("reads what was saved, and nothing that is damaged", () => {
    const saved = { ...lost, isAgreed: true as const, last: 7 };
    expect(parseLostAdmin(JSON.parse(JSON.stringify(saved)))).toEqual(saved);
    for (const raw of [undefined, null, 3, {}, { at: "1" }]) {
      expect(parseLostAdmin(raw)).toBeUndefined();
    }
    const damaged = { at: 1, before: { members: 3, removed: ["x"] }, last: "2" };
    const none = { members: {}, viewers: {}, removed: [] };
    expect(parseLostAdmin(damaged)).toEqual({ at: 1, before: none });
  });
});
