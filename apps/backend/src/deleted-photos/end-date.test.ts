import { expect, test } from "vite-plus/test";
import { countOn, type EndDate } from "./end-date";

const HOUR = 60 * 60_000;
const DAY = 24 * HOUR;
const START = 1_000 * DAY;
const MONTH: EndDate = { endsAt: START + 30 * DAY, countedAt: START };

test.each([
  ["six hours later", 6 * HOUR, 30 * DAY - 6 * HOUR],
  ["a day later", DAY, 29 * DAY],
  ["60 days later", 60 * DAY, 29 * DAY],
  ["60 days earlier", -60 * DAY, 30 * DAY],
])("%s the days left are counted on by a day at most", (_name, passed, left) => {
  const now = START + passed;
  expect(countOn(MONTH, { now })).toEqual({ endsAt: now + left, countedAt: now });
});

test("a clock that is wrong at every start costs no more days than there were starts", () => {
  let date = MONTH;
  for (let start = 1; start <= 10; start++) {
    date = countOn(date, { now: 0 });
    date = countOn(date, { now: START + start * DAY });
  }
  expect(date.endsAt).toBe(START + 10 * DAY + 20 * DAY);
});
