import { describe, expect, it } from "vite-plus/test";
import { isComputerPlatform, nameOfDevice } from "./computer-name";

describe("what a device calls itself until it is named", () => {
  it.each([
    ["darwin", "Mac"],
    ["win32", "Windows PC"],
    ["linux", "Linux computer"],
    ["ios", "iPhone"],
    ["android", "Android phone"],
    ["plan9", "Computer"],
  ])("a %s device is called %j", (platform, name) => {
    expect(nameOfDevice(platform, { isPhone: false })).toBe(name);
  });

  it("a phone tried out on a computer is called Phone", () => {
    expect(nameOfDevice("linux", { isPhone: true })).toBe("Phone");
  });
});

describe("whether Justus runs on a computer", () => {
  it.each([
    ["darwin", true],
    ["win32", true],
    ["linux", true],
    ["ios", false],
    ["android", false],
    ["plan9", false],
  ])("%s is a computer platform: %s", (platform, isComputer) => {
    expect(isComputerPlatform(platform)).toBe(isComputer);
  });
});
