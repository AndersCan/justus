import { describe, expect, it } from "vite-plus/test";
import { removeWhenFree } from "./remove-when-free";

function lockedFor(attempts: number) {
  const calls = { removed: 0, waited: 0 };
  const remove = async () => {
    calls.removed += 1;
    if (calls.removed <= attempts) {
      throw new DOMException("open", "NoModificationAllowedError");
    }
  };
  const wait = async () => {
    calls.waited += 1;
  };
  return { calls, remove, wait };
}

describe("removeWhenFree", () => {
  it("tries again until the file is let go", async () => {
    const { calls, remove, wait } = lockedFor(2);
    await removeWhenFree(remove, { wait });
    expect(calls).toEqual({ removed: 3, waited: 2 });
  });

  it("gives up with the reason when the file stays open", async () => {
    const { remove, wait } = lockedFor(Infinity);
    await expect(removeWhenFree(remove, { wait })).rejects.toMatchObject({
      name: "NoModificationAllowedError",
    });
  });
});
