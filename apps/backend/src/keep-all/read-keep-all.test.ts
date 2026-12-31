import { expect, test } from "vite-plus/test";
import { readKeepAll } from "./read-keep-all";

test("reads the saved setting and drops a damaged one", () => {
  expect(readKeepAll({ mobileData: true })).toEqual({ mobileData: true });
  expect(readKeepAll({ mobileData: true, skipsBigVideos: true })).toEqual({
    mobileData: true,
    skipsBigVideos: true,
  });
  expect(readKeepAll({ mobileData: true, skipsBigVideos: "yes" })).toEqual({ mobileData: true });
  expect(readKeepAll({ mobileData: false, extra: 1 })).toEqual({ mobileData: false });
  expect(readKeepAll({ mobileData: true, videosFirst: true })).toEqual({
    mobileData: true,
    videosFirst: true,
  });
  expect(readKeepAll({ mobileData: true, videosFirst: "yes" })).toEqual({ mobileData: true });
  expect(readKeepAll({ mobileData: false, videosFirst: false })).toEqual({ mobileData: false });
  for (const damaged of [undefined, null, true, "on", {}, { mobileData: "yes" }]) {
    expect(readKeepAll(damaged)).toBeUndefined();
  }
});
