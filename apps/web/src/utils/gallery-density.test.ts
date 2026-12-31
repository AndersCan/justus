import { describe, expect, test } from "vite-plus/test";
import { densityAfter, gridColsFor } from "./gallery-density";

describe("gridColsFor", () => {
  test("comfortable is the default, roomier grid", () => {
    expect(gridColsFor("comfortable")).toBe(
      "grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5",
    );
  });

  test("compact packs more columns per breakpoint", () => {
    expect(gridColsFor("compact")).toBe("grid-cols-3 sm:grid-cols-4 lg:grid-cols-6 xl:grid-cols-7");
  });

  test("dense packs the most: five in a row on a phone", () => {
    expect(gridColsFor("dense")).toBe("grid-cols-5 sm:grid-cols-7 lg:grid-cols-10 xl:grid-cols-12");
  });
});

describe("densityAfter", () => {
  test("smaller photos: 2, 3, then 5 in a row, and none after", () => {
    expect(densityAfter("comfortable", "smaller")).toBe("compact");
    expect(densityAfter("compact", "smaller")).toBe("dense");
    expect(densityAfter("dense", "smaller")).toBeUndefined();
  });

  test("bigger photos: the same way back", () => {
    expect(densityAfter("dense", "bigger")).toBe("compact");
    expect(densityAfter("compact", "bigger")).toBe("comfortable");
    expect(densityAfter("comfortable", "bigger")).toBeUndefined();
  });
});
