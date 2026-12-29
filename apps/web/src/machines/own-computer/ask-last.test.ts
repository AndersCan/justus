import { afterEach, expect, test, vi } from "vite-plus/test";
import type { Reply } from "../actor-utils";
import { askLast } from "./ask-last";

afterEach(() => {
  vi.useRealTimers();
});

/** What was shown, and a question whose answer the test gives. */
function asking() {
  const told: string[] = [];
  const read = vi.fn(() => Promise.resolve<Reply<string>>([undefined, "read again"]));
  const ask = askLast<string>({ read, tell: (summary) => told.push(summary) });
  return { told, read, ask };
}

test("an answer that comes after a newer one is not shown", async () => {
  const { told, ask } = asking();
  let answerOld = (_reply: Reply<string>) => {};
  const old = new Promise<Reply<string>>((resolve) => {
    answerOld = resolve;
  });
  const isOldDone = ask(() => old);
  await ask(() => Promise.resolve([undefined, "new"]));
  answerOld([undefined, "old"]);
  await expect(isOldDone).resolves.toBe(true);
  expect(told).toEqual(["new"]);
});

test("a question that got no answer is followed by a read, unless a newer one was asked", async () => {
  vi.useFakeTimers();
  const { told, read, ask } = asking();
  const isDone = ask(() => Promise.reject(new Error("late")));
  await ask(() => Promise.resolve([undefined, "new"]));
  await vi.runAllTimersAsync();
  await expect(isDone).resolves.toBe(false);
  expect(read).not.toHaveBeenCalled();
  await expect(ask(() => Promise.resolve([{ message: "no" }, undefined]))).resolves.toBe(false);
  await vi.runAllTimersAsync();
  expect(told).toEqual(["new", "read again"]);
});
