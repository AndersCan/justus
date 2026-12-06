import { expect, test } from "vite-plus/test";
import { fill } from "./fill";

test("a named placeholder takes its param", () => {
  expect(fill("Hi {name}", { name: "Ann" })).toBe("Hi Ann");
});

test("a missing param leaves the placeholder as written", () => {
  expect(fill("Hi {name}")).toBe("Hi {name}");
});

test("a plural placeholder picks the one branch only for 1", () => {
  const text = "Add {count} photo{count?:s} to";
  expect(fill(text, { count: 1 })).toBe("Add 1 photo to");
  expect(fill(text, { count: 2 })).toBe("Add 2 photos to");
  expect(fill(text, { count: 0 })).toBe("Add 0 photos to");
});

test("text without placeholders is unchanged", () => {
  expect(fill("Skip")).toBe("Skip");
});
