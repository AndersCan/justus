import { expect, test } from "vite-plus/test";
import { CoreError, type Either } from "@ekrooh/bare/core";
import { createFailedCalls, invokeRecorded } from "./failed-calls";

function clock(start = 1000) {
  let time = start;
  return { now: () => time++ };
}

test("find returns the call and time of a recorded failure", () => {
  const failed = createFailedCalls(clock(500).now);
  failed.record("boom", "justus.photos/list");
  expect(failed.find("boom")).toEqual({ call: "justus.photos/list", at: 500 });
});

test("the newest record wins for the same message", () => {
  const failed = createFailedCalls(clock().now);
  failed.record("boom", "a/one");
  failed.record("boom", "b/two");
  expect(failed.find("boom")?.call).toBe("b/two");
});

test("past the limit the oldest message is dropped", () => {
  const failed = createFailedCalls(clock().now, 2);
  failed.record("first", "x/1");
  failed.record("second", "x/2");
  failed.record("third", "x/3");
  expect(failed.find("first")).toBeUndefined();
  expect(failed.find("second")?.call).toBe("x/2");
  expect(failed.find("third")?.call).toBe("x/3");
});

test("re-recording a message refreshes it so it is not the next to go", () => {
  const failed = createFailedCalls(clock().now, 2);
  failed.record("first", "x/1");
  failed.record("second", "x/2");
  failed.record("first", "x/3");
  failed.record("third", "x/4");
  expect(failed.find("first")?.call).toBe("x/3");
  expect(failed.find("second")).toBeUndefined();
});

test("a failed tuple is recorded and returned unchanged", async () => {
  const failed = createFailedCalls(clock().now);
  const error = new CoreError("NOPE", "no such photo");
  const result: Either<CoreError, null> = [error, null];
  const out = await invokeRecorded({
    failed,
    envelope: { pluginId: "justus.photos", event: "get" },
    run: () => Promise.resolve(result),
  });
  expect(out).toBe(result);
  expect(failed.find("no such photo")?.call).toBe("justus.photos/get");
});

test("a success is not recorded", async () => {
  const failed = createFailedCalls(clock().now);
  const result: Either<CoreError, number> = [null, 42];
  const out = await invokeRecorded({
    failed,
    envelope: { pluginId: "p", event: "e" },
    run: () => Promise.resolve(result),
  });
  expect(out).toBe(result);
  expect(failed.find("42")).toBeUndefined();
});

test("a rejection is recorded and rethrown as the same error", async () => {
  const failed = createFailedCalls(clock().now);
  const error = new Error("socket closed");
  await expect(
    invokeRecorded({
      failed,
      envelope: { pluginId: "p", event: "e" },
      run: () => Promise.reject(error),
    }),
  ).rejects.toBe(error);
  expect(failed.find("socket closed")?.call).toBe("p/e");
});
