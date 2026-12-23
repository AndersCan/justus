import { expect, test, vi } from "vite-plus/test";
import { createPageHold } from "./page-hold";

test("a change runs at once when no step is on its way", () => {
  const ran: string[] = [];
  createPageHold().whenFree(() => ran.push("change"));
  expect(ran).toEqual(["change"]);
});

test("held changes run in the order they were asked for, once", () => {
  const hold = createPageHold();
  const ran: string[] = [];
  hold.hold();
  hold.whenFree(() => ran.push("first"));
  hold.whenFree(() => ran.push("second"));
  expect(ran).toEqual([]);
  hold.release();
  hold.release();
  expect(ran).toEqual(["first", "second"]);
});

test("a step that never lands holds a change for 5 seconds at most", () => {
  vi.useFakeTimers();
  const hold = createPageHold();
  const ran: string[] = [];
  hold.hold();
  hold.whenFree(() => ran.push("change"));
  vi.advanceTimersByTime(4_999);
  expect(ran).toEqual([]);
  vi.advanceTimersByTime(1);
  expect(ran).toEqual(["change"]);
  vi.useRealTimers();
});
