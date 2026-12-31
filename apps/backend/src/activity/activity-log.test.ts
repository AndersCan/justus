import { expect, it } from "vite-plus/test";
import {
  activityFromJson,
  type ActivityLog,
  activityToJson,
  currentLog,
  DAY_MS,
  DAYS_KEPT,
  isWholeSpan,
  LATEST_KEPT,
  MOST_PEOPLE_A_DAY,
  NO_ACTIVITY,
  SAME_MS,
  SOMEBODY,
  totalsOfLog,
  withHappening,
} from "./activity-log";

const NOW = 1000 * DAY_MS + 60_000;
const TODAY = 1000;

it("drops a day DAYS_KEPT days before today and keeps the day before it", () => {
  const log: ActivityLog = {
    ...NO_ACTIVITY,
    days: [
      { day: TODAY - DAYS_KEPT, saved: 1, asked: [], sent: {} },
      { day: TODAY - DAYS_KEPT + 1, saved: 2, asked: [], sent: {} },
    ],
  };
  expect(currentLog(log, { now: NOW })).toEqual({
    ...NO_ACTIVITY,
    days: [{ day: TODAY - DAYS_KEPT + 1, saved: 2, asked: [], sent: {} }],
  });
});

it("drops a latest entry whose day is that old", () => {
  const log: ActivityLog = {
    ...NO_ACTIVITY,
    since: 0,
    latest: [{ kind: "asked", album: "a", person: "p", name: "n", at: NOW - DAYS_KEPT * DAY_MS }],
  };
  expect(currentLog(log, { now: NOW })).toEqual({ ...NO_ACTIVITY, latest: [] });
});

it("drops a day and an entry after now, when the clock was set back", () => {
  const log: ActivityLog = {
    ...NO_ACTIVITY,
    days: [{ day: TODAY + 1, saved: 1, asked: [], sent: {} }],
    latest: [{ kind: "saved", album: "a", count: 1, at: NOW + 1 }],
  };
  expect(currentLog(log, { now: NOW })).toEqual(NO_ACTIVITY);
});

it("moves since back to now when it is after now", () => {
  const log: ActivityLog = { ...NO_ACTIVITY, since: NOW + 5 };
  expect(currentLog(log, { now: NOW })).toEqual({ ...NO_ACTIVITY, since: NOW });
});

it("loses nothing while the clock is wrong for a moment", () => {
  const happening = { kind: "saved", album: "a", count: 500 } as const;
  const before = withHappening({ ...NO_ACTIVITY, since: NOW - 5 }, { happening, now: NOW });
  const wrong = NOW - 60 * DAY_MS;
  const after = withHappening(before, { happening: { ...happening, count: 1 }, now: wrong });
  expect(currentLog(after, { now: wrong })).toMatchObject({ since: wrong, days: [{ saved: 1 }] });
  expect(currentLog(after, { now: NOW })).toMatchObject({ since: NOW - 5, days: [{ saved: 500 }] });
});

it("keeps the newest days only, as many as it reads again", () => {
  let log = NO_ACTIVITY;
  for (let day = 0; day <= DAYS_KEPT; day++) {
    const happening = { kind: "saved", album: "a", count: 1 } as const;
    log = withHappening(log, { happening, now: NOW + day * DAY_MS });
  }
  expect(log.days.map(({ day }) => day)).toEqual(
    Array.from({ length: DAYS_KEPT }, (_, at) => TODAY + 1 + at),
  );
  expect(activityFromJson(activityToJson(log))).toEqual(log);
});

it("counts whole days from its first one on, that day included", () => {
  const log: ActivityLog = { ...NO_ACTIVITY, since: TODAY * DAY_MS + DAY_MS - 1 };
  expect(isWholeSpan(log, { now: (TODAY + DAYS_KEPT) * DAY_MS - 1 })).toBe(false);
  expect(isWholeSpan(log, { now: (TODAY + DAYS_KEPT) * DAY_MS })).toBe(true);
});

it("counts somebody who asked twice as one person", () => {
  const happening = { kind: "asked", album: "a", person: "p", name: "n" } as const;
  const first = withHappening(NO_ACTIVITY, { happening, now: NOW });
  const next = withHappening(first, { happening, now: NOW });
  const other = { ...happening, person: "q" };
  const later = withHappening(next, { happening: other, now: NOW + DAY_MS });
  const last = withHappening(later, { happening, now: NOW + DAY_MS });
  expect(totalsOfLog(last, { now: NOW + DAY_MS }).asked).toBe(2);
});

it("counts saved by its count and asked by one on today's bucket", () => {
  const saved = withHappening(NO_ACTIVITY, {
    happening: { kind: "saved", album: "a", count: 3 },
    now: NOW,
  });
  const both = withHappening(saved, {
    happening: { kind: "asked", album: "a", person: "p", name: "n" },
    now: NOW,
  });
  expect(both.days).toEqual([{ day: TODAY, saved: 3, asked: ["p"], sent: {} }]);
});

it("counts sent under SOMEBODY once the day has MOST_PEOPLE_A_DAY people", () => {
  const sent = Object.fromEntries(
    Array.from({ length: MOST_PEOPLE_A_DAY }, (_, at) => [String(at), 1]),
  );
  const log: ActivityLog = { ...NO_ACTIVITY, days: [{ day: TODAY, saved: 0, asked: [], sent }] };
  const after = withHappening(log, {
    happening: { kind: "sent", album: "a", person: "new", bytes: 7 },
    now: NOW,
  });
  expect(after.days[0]?.sent[SOMEBODY]).toBe(7);
});

it("grows the latest entry of the same album within SAME_MS and moves it to the front", () => {
  const first = withHappening(NO_ACTIVITY, {
    happening: { kind: "saved", album: "a", count: 1 },
    now: NOW,
  });
  const other = withHappening(first, {
    happening: { kind: "saved", album: "b", count: 1 },
    now: NOW + 1,
  });
  const grown = withHappening(other, {
    happening: { kind: "saved", album: "a", count: 2 },
    now: NOW + SAME_MS,
  });
  expect(grown.latest).toEqual([
    { kind: "saved", album: "a", count: 3, at: NOW + SAME_MS },
    { kind: "saved", album: "b", count: 1, at: NOW + 1 },
  ]);
});

it("adds a new first entry for asked, keeping only the first LATEST_KEPT", () => {
  let log = NO_ACTIVITY;
  for (let at = 1; at <= LATEST_KEPT + 1; at++) {
    log = withHappening(log, {
      happening: { kind: "asked", album: "a", person: "p", name: "n" },
      now: NOW + at,
    });
  }
  expect(log.latest.map((entry) => entry.at)).toEqual(
    Array.from({ length: LATEST_KEPT }, (_, index) => NOW + LATEST_KEPT + 1 - index),
  );
});

it("never changes the log it was given", () => {
  const log: ActivityLog = {
    ...NO_ACTIVITY,
    days: [{ day: TODAY, saved: 1, asked: [], sent: {} }],
  };
  withHappening(log, { happening: { kind: "saved", album: "a", count: 5 }, now: NOW });
  expect(log).toEqual({ ...NO_ACTIVITY, days: [{ day: TODAY, saved: 1, asked: [], sent: {} }] });
});

it("sums every counted day into the totals", () => {
  const log: ActivityLog = {
    ...NO_ACTIVITY,
    days: [
      { day: TODAY - 1, saved: 2, asked: ["p"], sent: { p: 10 } },
      { day: TODAY, saved: 3, asked: [], sent: { p: 5, q: 4 } },
      { day: TODAY - DAYS_KEPT, saved: 100, asked: ["old"], sent: { p: 100 } },
    ],
  };
  expect(totalsOfLog(log, { now: NOW })).toEqual({
    saved: 5,
    asked: 1,
    sent: new Map([
      ["p", 15],
      ["q", 4],
    ]),
  });
});

it("gives zeros and an empty map when there are no days", () => {
  expect(totalsOfLog(NO_ACTIVITY, { now: NOW })).toEqual({
    saved: 0,
    asked: 0,
    sent: new Map(),
  });
});

it("writes version 1 with the log's own fields", () => {
  const log: ActivityLog = { ...NO_ACTIVITY, owner: "p", since: 5 };
  expect(activityToJson(log)).toEqual({ version: 1, owner: "p", since: 5, days: [], latest: [] });
});

it("reads back what activityToJson wrote", () => {
  const log = withHappening(NO_ACTIVITY, {
    happening: { kind: "sent", album: "a", person: "p", bytes: 5 },
    now: NOW,
  });
  expect(activityFromJson(activityToJson(log))).toEqual(log);
});

it("reads nothing from a file that is not an object or has another version", () => {
  expect(activityFromJson(undefined)).toBeUndefined();
  expect(
    activityFromJson({ version: 2, owner: "", since: 0, days: [], latest: [] }),
  ).toBeUndefined();
});

it("reads nothing when owner, since, days or latest has the wrong type", () => {
  expect(
    activityFromJson({ version: 1, owner: 1, since: 0, days: [], latest: [] }),
  ).toBeUndefined();
  expect(
    activityFromJson({ version: 1, owner: "", since: -1, days: [], latest: [] }),
  ).toBeUndefined();
  expect(
    activityFromJson({ version: 1, owner: "", since: 0, days: {}, latest: [] }),
  ).toBeUndefined();
});

it("reads nothing from a day or entry with a bad field or an unknown kind", () => {
  const badDay = { day: 1.5, saved: 0, asked: [], sent: {} };
  const badEntry = { kind: "nope", album: "a", at: 1 };
  expect(
    activityFromJson({ version: 1, owner: "", since: 0, days: [badDay], latest: [] }),
  ).toBeUndefined();
  expect(
    activityFromJson({ version: 1, owner: "", since: 0, days: [], latest: [badEntry] }),
  ).toBeUndefined();
});

it("reads nothing past DAYS_KEPT days", () => {
  const days = Array.from({ length: DAYS_KEPT + 1 }, (_, day) => ({
    day,
    saved: 0,
    asked: [],
    sent: {},
  }));
  expect(activityFromJson({ version: 1, owner: "", since: 0, days, latest: [] })).toBeUndefined();
});
