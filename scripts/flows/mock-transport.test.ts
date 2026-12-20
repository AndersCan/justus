import { afterEach, expect, test, vi } from "vite-plus/test";
import { friendsMachine } from "../../apps/web/src/machines/friends-machine.ts";

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

test("the friends load settles on the mock transport, so no invoke outlives its test", async () => {
  const errors: string[] = [];
  vi.spyOn(console, "error").mockImplementation((...args: unknown[]) => {
    const parts = args.map(String);
    const line = parts.join(" ");
    errors.push(line);
  });
  vi.useFakeTimers();

  /** Created as app.ts does, so the port is the gateway's real transport from getTransport(). */
  const actor = friendsMachine.create();
  /** The messenger's invoke timer is 5s; anything still pending fires here, inside the test. */
  await vi.advanceTimersByTimeAsync(10_000);
  actor.dispose();

  expect(errors.filter((line) => line.includes("[invoke]"))).toEqual([]);
});
