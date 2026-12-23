import { describe, expect, it } from "vite-plus/test";
import { nextDriveChange } from "./drive-change.ts";

function fakeDrive() {
  const counts = { unsubscribed: 0 };
  const handle: { fire?: () => void } = {};
  const drive = {
    onChange(callback: () => void) {
      handle.fire = callback;
      return () => {
        counts.unsubscribed++;
        handle.fire = undefined;
      };
    },
  };
  return { drive, handle, counts };
}

describe("nextDriveChange", () => {
  it("ends at once when woken, and leaves no waker or subscription behind", async () => {
    const fake = fakeDrive();
    const wakers = new Set<() => void>();
    const waiting = nextDriveChange(fake.drive, { fallbackMs: 60_000, wakers });
    expect(wakers.size).toBe(1);
    for (const wake of wakers) wake();
    await waiting;
    expect(wakers.size).toBe(0);
    expect(fake.counts.unsubscribed).toBe(1);
  });

  it("wakes on the next write and drops the subscription", async () => {
    const fake = fakeDrive();
    const waiting = nextDriveChange(fake.drive, { fallbackMs: 60_000, wakers: new Set() });
    fake.handle.fire?.();
    await waiting;
    expect(fake.counts.unsubscribed).toBe(1);
  });

  it("wakes on the fallback timer when no write comes", async () => {
    const fake = fakeDrive();
    await nextDriveChange(fake.drive, { fallbackMs: 10, wakers: new Set() });
    expect(fake.counts.unsubscribed).toBe(1);
  });

  it("falls back to the timer when the drive cannot report changes", async () => {
    const closed = {
      onChange(): () => void {
        throw new Error("drive is closed");
      },
    };
    await expect(
      nextDriveChange(closed, { fallbackMs: 10, wakers: new Set() }),
    ).resolves.toBeUndefined();
  });
});
