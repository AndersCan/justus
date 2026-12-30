import { describe, expect, test } from "vite-plus/test";
import { leaveHeld } from "./leave-held";

describe("leaveHeld", () => {
  const now = 1_000;

  test("holds while the time has not come yet", () => {
    expect(leaveHeld({ leaveHeldUntil: 2_000 }, now)).toBe(true);
  });

  test("lets go at the time, and when the time is not set", () => {
    expect(leaveHeld({ leaveHeldUntil: 1_000 }, now)).toBe(false);
    expect(leaveHeld({ leaveHeldUntil: 500 }, now)).toBe(false);
    expect(leaveHeld({}, now)).toBe(false);
  });
});
