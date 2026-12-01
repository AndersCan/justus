import { expect, test } from "vite-plus/test";
import { linkName } from "./link-name";

const DAY = 86_400_000;
const now = new Date(2026, 10, 19, 15, 0).getTime();
const morning = new Date(2026, 10, 19, 8, 10).getTime();
const yesterday = new Date(2026, 10, 18, 19).getTime();

test("a link of a known kind is named with its kind, its maker and when it was made", () => {
  const link = { madeAt: morning, endsAt: morning + DAY };
  expect(linkName(link, now)).toBe("1\u2011day link you made this morning");
  expect(linkName({ ...link, madeBy: "Ada" }, now)).toBe("1\u2011day link Ada made this morning");
});

test("a link of an odd length still says who made it and when", () => {
  const link = { madeAt: yesterday, endsAt: yesterday + 30 * 60_000 };
  expect(linkName(link, now)).toBe("Link you made yesterday evening");
  expect(linkName({ ...link, madeBy: "Ada" }, now)).toBe("Link Ada made yesterday evening");
});
