import type { ComputerActivity } from "@justus/core";
import { expect, test } from "vite-plus/test";
import { activityFacts, activityLines, peopleText, sizeText } from "./activity-texts";

const NOW = Date.UTC(2027, 0, 27, 12);
const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

function activity(facts: Partial<ComputerActivity> = {}): ComputerActivity {
  return {
    isPhoneConnected: true,
    saved: 0,
    sent: { bytes: 0, people: [], others: 0 },
    asked: 0,
    latest: [],
    ...facts,
  };
}

function lines({ owner = "Ben", ...facts }: Partial<ComputerActivity> & { owner?: string }) {
  return activityLines(activity(facts), { owner, now: NOW });
}

test("peopleText names one person, then two joined by and", () => {
  expect(peopleText({ bytes: 1, people: ["Ada"], others: 0 })).toBe("Ada");
  expect(peopleText({ bytes: 1, people: ["Ada", "Ben"], others: 0 })).toBe("Ada and Ben");
});

test("peopleText lists at most three names and counts the rest as others", () => {
  expect(peopleText({ bytes: 1, people: ["Ada", "Ben", "Cleo"], others: 0 })).toBe(
    "Ada, Ben and Cleo",
  );
  expect(peopleText({ bytes: 1, people: ["Ada", "Ben"], others: 2 })).toBe("Ada, Ben and 2 others");
  expect(peopleText({ bytes: 1, people: ["Ada", "Ben", "Cleo", "Dan"], others: 0 })).toBe(
    "Ada, Ben, Cleo and 1 other",
  );
});

test("peopleText says somebody for one unnamed person and a count for more", () => {
  expect(peopleText({ bytes: 1, people: [], others: 1 })).toBe("somebody");
  expect(peopleText({ bytes: 1, people: [], others: 3 })).toBe("3 people");
});

test("sizeText keeps one decimal under 10 MB and at least 0.1 MB", () => {
  expect(sizeText(3_400_000)).toBe("3.4 MB");
  expect(sizeText(1)).toBe("0.1 MB");
});

test("sizeText rounds to whole megabytes up to 999 MB", () => {
  expect(sizeText(45_000_000)).toBe("45 MB");
});

test("sizeText writes gigabytes with one decimal", () => {
  expect(sizeText(212_300_000_000)).toBe("212.3 GB");
});

test("activityLines starts with the free space", () => {
  expect(activityLines(activity({ freeBytes: 212_300_000_000 }), { owner: "", now: NOW })).toEqual([
    "212.3 GB free.",
  ]);
});

test("activityLines adds no line when nothing was saved, sent or asked", () => {
  expect(lines({ latest: [] })).toEqual([]);
});

test("activityLines heads the counts with the last 30 days, or the day since they began", () => {
  expect(lines({ saved: 1 })[0]).toBe("In the last 30 days:");
  expect(lines({ saved: 1, since: Date.UTC(2026, 11, 31) })[0]).toBe("Since 2026-12-31:");
});

test("activityLines says saved in the singular for one", () => {
  expect(lines({ saved: 1 })).toContain("  Saved 1 photo or video.");
  expect(lines({ saved: 52 })).toContain("  Saved 52 photos and videos.");
});

test("activityLines names who was sent to and how much", () => {
  const sent = { bytes: 1_200_000_000, people: ["Ada", "Cleo"], others: 0 };
  expect(lines({ sent })).toContain("  Sent 1.2 GB to Ada and Cleo.");
});

test("activityLines says who asked while the phone was away, or the phone when unnamed", () => {
  expect(lines({ asked: 4 })).toContain(
    "  4 people wanted to join while Ben's phone wasn't connected.",
  );
  expect(lines({ asked: 1, owner: "" })).toContain(
    "  1 person wanted to join while the phone wasn't connected.",
  );
});

test("activityLines shows the latest with how long ago, and names albums and people", () => {
  const latest = [
    {
      kind: "sent" as const,
      at: NOW - 5 * MINUTE,
      album: "Summer 2026",
      person: "Cleo",
      bytes: 45_000_000,
    },
    { kind: "saved" as const, at: NOW - 2 * HOUR, count: 3 },
    { kind: "asked" as const, at: NOW - 3 * DAY, album: "Beach week", person: "Dan" },
    { kind: "asked" as const, at: NOW - DAY, person: undefined },
    { kind: "sent" as const, at: NOW, bytes: 1_000_000 },
  ];
  const output = lines({ saved: 1, latest });
  expect(output.slice(output.indexOf("Latest:"))).toEqual([
    "Latest:",
    "  5 min ago: sent 45 MB of Summer 2026 to Cleo.",
    "  2 hr ago: saved 3 photos and videos.",
    "  3 days ago: Dan wanted to join Beach week.",
    "  1 day ago: Somebody wanted to join an album.",
    "  just now: sent 1.0 MB to somebody.",
  ]);
});

test("activityFacts gives times as ISO and keeps unset fields unset", () => {
  const facts = activityFacts(
    activity({ since: NOW, latest: [{ kind: "saved", at: NOW, count: 2 }] }),
  );
  expect(facts).toEqual({
    photosHere: undefined,
    since: "2027-01-27T12:00:00.000Z",
    saved: 0,
    sentBytes: 0,
    sentTo: [],
    sentToOthers: 0,
    joinRequests: 0,
    latest: [{ kind: "saved", at: "2027-01-27T12:00:00.000Z", count: 2 }],
  });
});
