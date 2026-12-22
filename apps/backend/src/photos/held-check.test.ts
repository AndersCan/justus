import { describe, expect, it } from "vite-plus/test";
import { createHeldCheck, type CheckedPhoto } from "./held-check.ts";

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
});
