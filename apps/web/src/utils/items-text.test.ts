import { describe, expect, it } from "vite-plus/test";
import { countItems, itemsText } from "./items-text";

describe("countItems", () => {
  it("counts items with a video apart from photos", () => {
    expect(countItems([{}, { video: true }, {}])).toEqual({ photos: 2, videos: 1 });
  });

  it("counts nothing in an empty list", () => {
    expect(countItems([])).toEqual({ photos: 0, videos: 0 });
  });
});

describe("itemsText", () => {
  it.each([
    [0, 0, "0 photos"],
    [1, 0, "1 photo"],
    [5, 0, "5 photos"],
    [0, 1, "1 video"],
    [0, 2, "2 videos"],
    [1, 1, "1 photo and 1 video"],
    [3, 1, "3 photos and 1 video"],
    [1, 2, "1 photo and 2 videos"],
    [3, 2, "3 photos and 2 videos"],
  ])("%i photos and %i videos read as %s", (photos, videos, text) => {
    expect(itemsText({ photos, videos })).toBe(text);
  });
});
