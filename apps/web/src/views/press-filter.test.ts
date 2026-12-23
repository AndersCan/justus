import { expect, test } from "vite-plus/test";
import { pressFilter } from "./press-filter";

const first = { id: "a", at: 1_000, x: 300, y: 200 };

test("the second tap of a double tap does nothing to the row that slid up", () => {
  const isNewPress = pressFilter();
  expect(isNewPress(first)).toBe(true);
  expect(isNewPress({ id: "b", at: 1_180, x: 304, y: 197 })).toBe(false);
});

test("a held key takes one row, however long it is held", () => {
  const isNewPress = pressFilter();
  const answers = Array.from({ length: 30 }, (_, index) =>
    isNewPress({ id: index === 0 ? "a" : "b", at: index * 33, x: 0, y: 0 }),
  );
  expect(answers.filter(Boolean)).toHaveLength(1);
});

test.each([
  ["another row's button, right away", { id: "b", at: 1_100, x: 300, y: 280 }],
  ["the row that slid up, half a second later", { id: "b", at: 1_500, x: 300, y: 200 }],
])("a deliberate second press works at once: %s", (_name, second) => {
  const isNewPress = pressFilter();
  isNewPress(first);
  expect(isNewPress(second)).toBe(true);
});
