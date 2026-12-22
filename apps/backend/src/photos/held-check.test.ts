import { describe, expect, it } from "vite-plus/test";
import { createHeldCheck, heldRetryDelay, type CheckedPhoto } from "./held-check.ts";

const photo = (id: string, driveKey = "new"): CheckedPhoto => ({ id, ext: ".jpg", driveKey });

function recorder(here: readonly string[]) {
  const calls: string[] = [];
  return {
    calls,
    io: {
      async isHere(p: CheckedPhoto) {
        calls.push(`look ${p.driveKey}:${p.id}`);
        return here.includes(`${p.driveKey}:${p.id}`);
      },
      async mark(id: string) {
        calls.push(`mark ${id}`);
      },
      async unmark(id: string) {
        calls.push(`unmark ${id}`);
        return true;
      },
      failed(thrown: unknown) {
        calls.push(`failed ${String(thrown)}`);
      },
    },
  };
}

describe("createHeldCheck", () => {
  it("drops the mark of a photo whose bytes are not on the drive it is read from", async () => {
    const { calls, io } = recorder(["new:kept"]);
    const marked = new Set(["kept", "gone"]);
    await createHeldCheck().run({ photos: [photo("kept"), photo("gone")], marked, io });
    expect(calls).toEqual(["look new:kept", "look new:gone", "unmark gone"]);
  });

  it("marks an earlier photo only when its bytes are here", async () => {
    const { calls, io } = recorder(["new:a"]);
    const check = createHeldCheck();
    check.addEarlier(["a", "b"]);
    await check.run({ photos: [photo("a"), photo("b")], marked: new Set(), io });
    expect(calls).toEqual(["look new:a", "mark a", "look new:b"]);
  });

  it("looks once per drive, and again when the photo moves to another drive", async () => {
    const { calls, io } = recorder(["old:a"]);
    const check = createHeldCheck();
    const marked = new Set(["a"]);
    await check.run({ photos: [photo("a", "old")], marked, io });
    await check.run({ photos: [photo("a", "old")], marked, io });
    await check.run({ photos: [photo("a", "new")], marked, io });
    expect(calls).toEqual(["look old:a", "look new:a", "unmark a"]);
  });

  it("never looks at a photo this phone does not claim", async () => {
    const { calls, io } = recorder([]);
    await createHeldCheck().run({ photos: [photo("a")], marked: new Set(), io });
    expect(calls).toEqual([]);
  });

  it("looks again at a photo whose mark could not be deleted, only once a retry is due", async () => {
    const { calls, io } = recorder([]);
    const marked = new Set(["a"]);
    const photos = [photo("a")];
    const check = createHeldCheck();
    await check.run({ photos, marked, io: { ...io, unmark: async () => false } });
    expect(check.owes()).toBe(true);
    await check.run({ photos, marked, io });
    expect(calls).toEqual(["look new:a"]);
    check.retryOwed();
    await check.run({ photos, marked, io });
    expect(calls).toEqual(["look new:a", "look new:a", "unmark a"]);
    expect(check.owes()).toBe(false);
  });

  it("checks the other photos when one look fails, and owes that one", async () => {
    const { calls, io } = recorder([]);
    const check = createHeldCheck();
    async function isHere(looked: CheckedPhoto) {
      if (looked.id === "bad") throw new Error("disk error");
      return io.isHere(looked);
    }
    const marked = new Set(["bad", "gone"]);
    await check.run({ photos: [photo("bad"), photo("gone")], marked, io: { ...io, isHere } });
    expect(calls).toEqual(["failed Error: disk error", "look new:gone", "unmark gone"]);
    expect(check.owes()).toBe(true);
  });
});

describe("heldRetryDelay", () => {
  it("starts at 2 seconds, doubles, and stays at 5 minutes", () => {
    expect([0, 1, 2, 8, 5_000].map(heldRetryDelay)).toEqual([
      2_000, 4_000, 8_000, 300_000, 300_000,
    ]);
  });
});
