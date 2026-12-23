import { afterEach, expect, test } from "vite-plus/test";
import { fakePhoneClock } from "./phone-clock.fake";
import { linkName } from "./link-name";

function undoNothing(): void {}
let undoClock = undoNothing;
function enGbClock(): void {
  undoClock = fakePhoneClock("en-GB");
}
afterEach(() => undoClock());

const DAY = 86_400_000;
const now = new Date(2026, 10, 19, 15, 0).getTime();
const morning = new Date(2026, 10, 19, 8, 10).getTime();
const yesterday = new Date(2026, 10, 18, 19).getTime();

test("a link of a known kind is named with its kind and its maker; a link you made has no line", () => {
  enGbClock();
  const link = { madeAt: morning, endsAt: morning + DAY };
  expect(linkName(link, now)).toBe("");
  expect(linkName({ ...link, madeBy: "Ada" }, now)).toBe("1\u2011day link by Ada");
});

test("a link of an odd length still says who made it and when", () => {
  enGbClock();
  const link = { madeAt: yesterday, endsAt: yesterday + 30 * 60_000 };
  expect(linkName(link, now)).toBe("Link you made yesterday at 19:00");
  expect(linkName({ ...link, madeBy: "Ada" }, now)).toBe("Link Ada made yesterday at 19:00");
});
