import { describe, expect, test } from "vite-plus/test";
import { zoomAfter, gridColsFor } from "./gallery-density";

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

describe("zoomAfter", () => {
  test("smaller photos: 2, 3, then 5 in a row, then months, a year, all years, and none after", () => {
    expect(zoomAfter("comfortable", "smaller")).toBe("compact");
    expect(zoomAfter("compact", "smaller")).toBe("dense");
    expect(zoomAfter("dense", "smaller")).toBe("month");
    expect(zoomAfter("month", "smaller")).toBe("year");
    expect(zoomAfter("year", "smaller")).toBe("years");
    expect(zoomAfter("years", "smaller")).toBeUndefined();
  });

  test("bigger photos: the same way back", () => {
    expect(zoomAfter("years", "bigger")).toBe("year");
    expect(zoomAfter("year", "bigger")).toBe("month");
    expect(zoomAfter("month", "bigger")).toBe("dense");
    expect(zoomAfter("dense", "bigger")).toBe("compact");
    expect(zoomAfter("compact", "bigger")).toBe("comfortable");
    expect(zoomAfter("comfortable", "bigger")).toBeUndefined();
  });
});
