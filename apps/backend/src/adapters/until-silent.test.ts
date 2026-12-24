import { afterEach, beforeEach, expect, it, vi } from "vite-plus/test";
import { untilSilent } from "./until-silent.ts";

beforeEach(() => void vi.useFakeTimers());
afterEach(() => void vi.useRealTimers());

function watch(peers: { stream: { rawBytesRead: number } }[]) {
  const seen = { isSilent: false };
  const silence = untilSilent({ peers });
  void silence.comes.then(() => (seen.isSilent = true));
  return { seen, stop: silence.stop };
}

it("is silent soon when nobody is connected", async () => {
  const { seen, stop } = watch([]);
  await vi.advanceTimersByTimeAsync(1_000);
  expect(seen.isSilent).toBe(true);
  stop();
});

it("is silent soon after the last phone leaves", async () => {
  const peers = [{ stream: { rawBytesRead: 0 } }];
  const { seen, stop } = watch(peers);
  await vi.advanceTimersByTimeAsync(5_000);
  expect(seen.isSilent).toBe(false);
  peers.pop();
  await vi.advanceTimersByTimeAsync(1_000);
  expect(seen.isSilent).toBe(true);
  stop();
});

it("waits for as long as a slow phone sends", async () => {
  const stream = { rawBytesRead: 0 };
  const { seen, stop } = watch([{ stream }]);
  for (let second = 0; second < 300; second++) {
    stream.rawBytesRead += 500;
    await vi.advanceTimersByTimeAsync(1_000);
  }
  expect(seen.isSilent).toBe(false);
  stop();
});

it("does not wait for a phone that only stays connected", async () => {
  const stream = { rawBytesRead: 0 };
  const { seen, stop } = watch([{ stream }]);
  for (let second = 0; second < 31; second++) {
    stream.rawBytesRead += 5;
    await vi.advanceTimersByTimeAsync(1_000);
  }
  expect(seen.isSilent).toBe(true);
  stop();
});

it("does not wait for many phones that only stay connected", async () => {
  const peers = Array.from({ length: 20 }, () => ({ stream: { rawBytesRead: 0 } }));
  const { seen, stop } = watch(peers);
  for (let second = 0; second < 31; second++) {
    for (const { stream } of peers) stream.rawBytesRead += 12;
    await vi.advanceTimersByTimeAsync(1_000);
  }
  expect(seen.isSilent).toBe(true);
  stop();
});
