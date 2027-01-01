import { describe, expect, test } from "vite-plus/test";
import { FULL_LADDER_MS, nextLook, RESTART_LADDER_MS } from "./look-ladder";

describe("nextLook", () => {
  test("online moves to the next step", () => {
    expect(nextLook(FULL_LADDER_MS, { done: 0, isOnline: true })).toBe(1);
  });

  test("offline skips to the first step of 30 s or more when the next one is shorter", () => {
    expect(nextLook(FULL_LADDER_MS, { done: 0, isOnline: false })).toBe(6);
    expect(nextLook(RESTART_LADDER_MS, { done: 0, isOnline: false })).toBe(2);
  });

  test("offline moves to the next step when it already waits 30 s or more", () => {
    expect(nextLook(FULL_LADDER_MS, { done: 5, isOnline: false })).toBe(6);
    expect(nextLook(FULL_LADDER_MS, { done: 6, isOnline: false })).toBe(7);
  });

  test("the last step ends the search, online or offline", () => {
    expect([
      nextLook(FULL_LADDER_MS, { done: 7, isOnline: true }),
      nextLook(FULL_LADDER_MS, { done: 7, isOnline: false }),
    ]).toEqual([undefined, undefined]);
  });
});
