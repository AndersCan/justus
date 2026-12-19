// @vitest-environment happy-dom
import { beforeEach, describe, expect, test, vi } from "vite-plus/test";
import { render } from "lit-html";

const hoisted = vi.hoisted(() => ({
  confirmAction: vi.fn(),
  friendsList: vi.fn(),
  blocksList: vi.fn(),
  blocksAdd: vi.fn(),
  blocksRemove: vi.fn(),
  folders: vi.fn(),
}));
vi.mock("./toast", () => ({ toast: vi.fn() }));
vi.mock("./confirm", () => ({
  confirmAction: hoisted.confirmAction,
  confirmWithCheckbox: vi.fn(),
}));
vi.mock("../gateway", () => ({
  gateway: {
    folders: hoisted.folders,
    offerAlbum: vi.fn(),
    friends: {
      list: hoisted.friendsList,
      add: vi.fn(),
      rename: vi.fn(),
      remove: vi.fn(),
      words: vi.fn(),
    },
    blocks: { list: hoisted.blocksList, add: hoisted.blocksAdd, remove: hoisted.blocksRemove },
  },
}));

beforeEach(() => {
  hoisted.confirmAction.mockReset();
  hoisted.blocksAdd.mockReset().mockResolvedValue([null, {}]);
  hoisted.blocksRemove.mockReset().mockResolvedValue([null, {}]);
  hoisted.folders.mockResolvedValue([null, { folders: [], archived: [] }]);
  hoisted.friendsList.mockResolvedValue([null, { friends: [{ identity: BEN, name: "Ben B" }] }]);
  hoisted.blocksList.mockResolvedValue([null, { blocked: [] }]);
});

const BEN = "b".repeat(64);
const CAL = "c".repeat(64);

async function open(identity: string, blockedNow: { identity: string; name: string }[] = []) {
  hoisted.blocksList.mockResolvedValue([
    null,
    { blocked: blockedNow.map((b) => ({ ...b, at: 1 })) },
  ]);
  vi.resetModules();
  const { friendSheetView } = await import("./friend-sheet");
  const { friendsActor, friends } = await import("../machines/friends-machine");
  const { blocksActor } = await import("../machines/blocks-machine");
  await friendsActor.settled();
  await blocksActor.settled();
  friends.open({ identity, ownName: "Someone" });
  const host = document.createElement("div");
  render(friendSheetView(), host);
  return { host, friendsActor, blocksActor };
}

const blockButton = (host: HTMLElement) =>
  host.querySelector<HTMLButtonElement>("[data-friend-block]");

describe("friend sheet Block and Unblock", () => {
  test("a person not blocked gets Block", async () => {
    const { host } = await open(CAL);
    expect(blockButton(host)?.textContent?.trim()).toBe("Block");
  });

  test("a blocked person gets Unblock instead of Block", async () => {
    const { host } = await open(BEN, [{ identity: BEN, name: "Ben B" }]);
    expect(blockButton(host)?.textContent?.trim()).toBe("Unblock");
  });

  test("Block asks to confirm, and only a yes blocks the person", async () => {
    hoisted.confirmAction.mockResolvedValue(false);
    const { host, blocksActor } = await open(CAL);
    blockButton(host)!.click();
    await blocksActor.settled();
    expect(hoisted.confirmAction).toHaveBeenCalledWith(
      expect.objectContaining({ title: "Block Someone?", confirmLabel: "Block" }),
    );
    expect(hoisted.blocksAdd).not.toHaveBeenCalled();
  });

  test("confirming Block writes the person to the blocked list", async () => {
    hoisted.confirmAction.mockResolvedValue(true);
    const { host, blocksActor } = await open(CAL);
    blockButton(host)!.click();
    await blocksActor.settled();
    expect(hoisted.blocksAdd).toHaveBeenCalledWith(CAL, "Someone");
  });

  test("Unblock takes the person off the list without asking", async () => {
    const { host, blocksActor } = await open(BEN, [{ identity: BEN, name: "Ben B" }]);
    blockButton(host)!.click();
    await blocksActor.settled();
    expect(hoisted.confirmAction).not.toHaveBeenCalled();
    expect(hoisted.blocksRemove).toHaveBeenCalledWith(BEN);
  });
});
