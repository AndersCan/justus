import { afterEach, expect, test } from "vite-plus/test";
import { clockTime, formatDay, linkEndText, linkMadeAtText, linkMadeText } from "./time";
import { fakePhoneClock } from "./phone-clock.fake";

function undoNothing(): void {}
let undoClock = undoNothing;
function phoneClock(locale: string): void {
  undoClock();
  undoClock = fakePhoneClock(locale);
}
afterEach(() => undoClock());

test("a link ending later the same day shows only the time", () => {
  phoneClock("en-GB");
  const now = new Date(2026, 10, 7, 9, 0).getTime();
  expect(linkEndText(new Date(2026, 10, 7, 14, 5).getTime(), now)).toBe("14:05");
  expect(linkEndText(new Date(2026, 10, 7, 0, 7).getTime(), now)).toBe("00:07");
});

test("a link ending on another day shows weekday, date and time", () => {
  phoneClock("en-GB");
  const now = new Date(2026, 10, 7, 9, 0).getTime();
  expect(linkEndText(new Date(2026, 10, 14, 14, 5).getTime(), now)).toBe("Sat 14 Nov 14:05");
  expect(linkEndText(new Date(2027, 0, 1, 8, 30).getTime(), now)).toBe("Fri 1 Jan 08:30");
});

test("formatDay says hours, then the weekday, then the date", () => {
  const now = new Date(2026, 10, 18, 9, 0).getTime();
  const h = 3_600_000;
  expect(formatDay(now - 2 * h, now)).toBe("2 hr ago");
  expect(formatDay(now - 23.9 * h, now)).toBe("23 hr ago");
  expect(formatDay(new Date(2026, 10, 17, 9, 0).getTime(), now)).toBe("Tuesday");
  expect(formatDay(new Date(2026, 10, 14, 20, 0).getTime(), now)).toBe("Saturday");
  expect(formatDay(now - (7 * 24 - 1) * h, now)).toBe("Wednesday");
  expect(formatDay(new Date(2026, 10, 11, 9, 0).getTime(), now)).toBe("November 11, 2026");
});

test("linkMadeText (the removed line) says the part of today or yesterday, then the date, never a clock time", () => {
  const now = new Date(2026, 10, 19, 15, 0).getTime();
  const at = (y: number, m: number, d: number, h: number, min = 0) =>
    linkMadeText(new Date(y, m, d, h, min).getTime(), now);
  const out = [
    [at(2026, 10, 19, 0, 16), "this morning"],
    [at(2026, 10, 19, 12), "this afternoon"],
    [at(2026, 10, 19, 14, 59), "this afternoon"],
    [at(2026, 10, 18, 19), "yesterday evening"],
    [at(2026, 10, 18, 9), "yesterday morning"],
    [at(2026, 10, 18, 13), "yesterday afternoon"],
    [at(2026, 10, 12, 23, 59), "on 12 Nov"],
    [at(2025, 11, 31, 9), "on 31 Dec 2025"],
    [
      linkMadeText(new Date(2026, 10, 19, 18).getTime(), new Date(2026, 10, 19, 21).getTime()),
      "this evening",
    ],
  ] as const;
  for (const [got, want] of out) {
    expect(got).toBe(want);
    expect(got).not.toMatch(/\d:\d/);
  }
});

test("clockTime follows the phone's 24 or 12-hour clock, in Latin digits, with no breaking space", () => {
  function at(hour: number, min: number): number {
    return new Date(2026, 10, 19, hour, min).getTime();
  }
  phoneClock("en-GB");
  expect([clockTime(at(9, 5)), clockTime(at(0, 5)), clockTime(at(21, 5))]).toEqual([
    "09:05",
    "00:05",
    "21:05",
  ]);
  phoneClock("en-US");
  expect([clockTime(at(9, 5)), clockTime(at(0, 5)), clockTime(at(21, 5))]).toEqual([
    "9:05\u00a0AM",
    "12:05\u00a0AM",
    "9:05\u00a0PM",
  ]);
  expect(clockTime(at(9, 5))).not.toMatch(/[ \u202f]/);
  phoneClock("ar-EG");
  expect(clockTime(at(21, 5))).toMatch(/^9:05/);
});

test("a link reads its clock time on every day", () => {
  const now = new Date(2026, 10, 19, 15, 0).getTime();
  function at(year: number, month: number, day: number, hour: number, min = 0): string {
    return linkMadeAtText(new Date(year, month, day, hour, min).getTime(), now);
  }
  phoneClock("en-GB");
  expect([
    at(2026, 10, 19, 8, 10),
    at(2026, 10, 19, 0, 16),
    at(2026, 10, 18, 19),
    at(2026, 10, 12, 23, 59),
    at(2025, 11, 31, 9),
  ]).toEqual([
    "at 08:10",
    "at 00:16",
    "yesterday at 19:00",
    "on 12\u00a0Nov at 23:59",
    "on 31\u00a0Dec\u00a02025 at 09:00",
  ]);
  phoneClock("en-US");
  expect([at(2026, 10, 19, 8, 10), at(2026, 10, 18, 19), at(2026, 10, 12, 23, 59)]).toEqual([
    "at 8:10\u00a0AM",
    "yesterday at 7:00\u00a0PM",
    "on 12\u00a0Nov at 11:59\u00a0PM",
  ]);
});

test("a link made just after midnight or just before it names the right day", () => {
  const now = new Date(2026, 11, 2, 0, 1).getTime();
  phoneClock("en-GB");
  expect(linkMadeAtText(new Date(2026, 11, 1, 23, 59).getTime(), now)).toBe("yesterday at 23:59");
  expect(linkMadeAtText(new Date(2026, 11, 2, 0, 0).getTime(), now)).toBe("at 00:00");
});

test("a link stamped ahead by another phone's clock reads now's time, today", () => {
  const now = new Date(2026, 11, 2, 9, 5, 30).getTime();
  phoneClock("en-GB");
  expect(linkMadeAtText(now - 10_000, now)).toBe("at 09:05");
  expect(linkMadeAtText(now + 3 * 60_000, now)).toBe("at 09:05");
});

test("the made time and the end time of one link use one clock style", () => {
  const made = new Date(2026, 11, 2, 9, 5).getTime();
  const now = made + 60_000;
  phoneClock("en-US");
  expect(linkMadeAtText(made, now)).toBe("at 9:05\u00a0AM");
  expect(linkEndText(made + 86_400_000, now)).toBe("Thu 3 Dec 9:05\u00a0AM");
  expect(linkEndText(made + 3_600_000, now)).toBe("10:05\u00a0AM");
});
