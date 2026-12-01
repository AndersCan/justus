// @vitest-environment happy-dom
import { describe, expect, test, vi } from "vite-plus/test";

const hoisted = vi.hoisted(() => ({
  toast: vi.fn(),
  remove: vi.fn(),
  list: vi.fn(),
}));
vi.mock("./toast", () => ({ toast: hoisted.toast }));
vi.mock("../gateway", () => ({
  gateway: { friends: { list: hoisted.list, add: vi.fn(), remove: hoisted.remove } },
}));

const BEN = "b".repeat(64);

async function setup(removeResult: unknown) {
  hoisted.toast.mockReset();
  hoisted.list.mockResolvedValue([null, { friends: [{ identity: BEN, name: "Ben" }] }]);
  hoisted.remove.mockResolvedValue(removeResult);
  vi.resetModules();
  await import("./friend-sheet");
  const { friendsActor, friends } = await import("../machines/friends-machine");
  await friendsActor.settled();
  friends.remove(BEN);
  await friendsActor.settled();
}

describe("friend sheet toasts", () => {
  test("a removed friend is announced by name", async () => {
    await setup([null, { removed: true }]);
    expect(hoisted.toast).toHaveBeenCalledWith("Removed Ben from friends");
  });

  test("a failed removal says so by name", async () => {
    await setup([{ message: "boom" }, null]);
    expect(hoisted.toast).toHaveBeenCalledWith("Couldn't remove Ben. Try again.");
  });

  test("the toast names the albums the friend was taken out of", async () => {
    const { friendRemovedText } = await import("./friend-sheet");
    expect(friendRemovedText({ name: "Ben", albums: ["Summer", "Winter"] })).toBe(
      "Removed Ben from friends and from Summer and Winter.",
    );
  });

  test("a failed album is named after the ones that worked", async () => {
    const { friendRemovedText } = await import("./friend-sheet");
    expect(friendRemovedText({ name: "Ben", albums: ["Summer"], failed: ["Winter"] })).toBe(
      "Removed Ben from friends and from Summer. Couldn't remove Ben from Winter.",
    );
  });

  test("when every album failed the friend is still said to be removed", async () => {
    const { friendRemovedText } = await import("./friend-sheet");
    expect(friendRemovedText({ name: "Ben", albums: [], failed: ["Winter"] })).toBe(
      "Removed Ben from friends. Couldn't remove Ben from Winter.",
    );
  });
});
