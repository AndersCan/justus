// @vitest-environment happy-dom
import { beforeEach, describe, expect, test, vi } from "vite-plus/test";
import { render } from "lit-html";
import { openReportSheet } from "./report-sheet";

// The status the sync machine reports for the next open(); set per test.
let syncStatus: unknown = null;

const hoisted = vi.hoisted(() => ({
  confirmAction: vi.fn(),
  friendsList: vi.fn(),
  blocksList: vi.fn(),
  blocksAdd: vi.fn(),
  blocksRemove: vi.fn(),
  folders: vi.fn(),
  linkHolders: vi.fn(),
  link: vi.fn(),
}));
vi.mock("./toast", () => ({ toast: vi.fn() }));
vi.mock("./report-sheet", () => ({ openReportSheet: vi.fn() }));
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
      words: async () => [null, {}],
      linkHolders: hoisted.linkHolders,
      link: hoisted.link,
    },
    blocks: { list: hoisted.blocksList, add: hoisted.blocksAdd, remove: hoisted.blocksRemove },
  },
}));

beforeEach(() => {
  hoisted.confirmAction.mockReset();
  hoisted.link.mockReset().mockResolvedValue([null, { link: {} }]);
  hoisted.linkHolders.mockResolvedValue([null, { heldBy: [BEN] }]);
  hoisted.blocksAdd.mockReset().mockResolvedValue([null, {}]);
  hoisted.blocksRemove.mockReset().mockResolvedValue([null, {}]);
  hoisted.folders.mockResolvedValue([null, { folders: [], archived: [] }]);
  hoisted.friendsList.mockResolvedValue([null, { friends: [{ identity: BEN, name: "Ben B" }] }]);
  hoisted.blocksList.mockResolvedValue([null, { blocked: [] }]);
});

const BEN = "b".repeat(64);
const CAL = "c".repeat(64);

interface BlockedNow {
  identity: string;
  name: string;
  otherPhones?: string[];
}

async function open(identity: string, blockedNow: BlockedNow[] = []) {
  hoisted.blocksList.mockResolvedValue([
    null,
    { blocked: blockedNow.map((b) => ({ ...b, at: 1 })) },
  ]);
  vi.resetModules();
  const { friendSheetView } = await import("./friend-sheet");
  const { friendsActor, friends } = await import("../machines/friends-machine");
  const { blocksActor } = await import("../machines/blocks-machine");
  const { syncActor } = await import("../machines/sync-machine");
  if (syncStatus) {
    vi.spyOn(syncActor, "snapshot").mockReturnValue({ context: { status: syncStatus } } as never);
  }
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

  test("a person blocked through their new phone gets Unblock under their first one", async () => {
    const { host, blocksActor } = await open(BEN, [
      { identity: CAL, name: "Ben B", otherPhones: [BEN] },
    ]);
    expect(blockButton(host)?.textContent?.trim()).toBe("Unblock");
    blockButton(host)!.click();
    await blocksActor.settled();
    expect(hoisted.blocksRemove).toHaveBeenCalledWith(BEN);
    expect(blockButton(host)?.textContent?.trim()).toBe("Block");
  });

  test("opening the sheet reads the blocked list again", async () => {
    const { host, blocksActor } = await open(BEN, [{ identity: CAL, name: "Ben B" }]);
    expect(blockButton(host)?.textContent?.trim()).toBe("Block");
    const blocked = [{ identity: CAL, name: "Ben B", at: 1, otherPhones: [BEN] }];
    hoisted.blocksList.mockResolvedValue([null, { blocked }]);
    const { rememberFocus } = await import("./friend-sheet");
    rememberFocus(document.createElement("button"));
    await blocksActor.settled();
    expect(blockButton(host)?.textContent?.trim()).toBe("Unblock");
  });

  test("Block asks to confirm, and only a yes blocks the person", async () => {
    hoisted.confirmAction.mockResolvedValue(false);
    const { host, blocksActor } = await open(CAL);
    blockButton(host)!.click();
    await vi.waitFor(() => expect(hoisted.confirmAction).toHaveBeenCalledTimes(1));
    await blocksActor.settled();
    expect(hoisted.confirmAction).toHaveBeenCalledWith(
      expect.objectContaining({ title: "Block Someone?", confirmLabel: "Block" }),
    );
    expect(hoisted.blocksAdd).not.toHaveBeenCalled();
  });

  test.each([
    ["somebody who has the friend link", BEN, [null, { heldBy: [BEN] }], true],
    ["somebody else", CAL, [null, { heldBy: [BEN] }], false],
    ["anybody when the link cannot be read", BEN, [{ message: "no answer" }, null], false],
  ])("blocking %s says whether the friend link stops working", async (_who, id, answer, says) => {
    hoisted.confirmAction.mockResolvedValue(false);
    hoisted.linkHolders.mockResolvedValue(answer);
    const { host } = await open(id);
    blockButton(host)!.click();
    blockButton(host)!.click();
    await vi.waitFor(() => expect(hoisted.confirmAction).toHaveBeenCalled());
    expect(hoisted.confirmAction).toHaveBeenCalledTimes(1);
    const { detail } = hoisted.confirmAction.mock.calls[0]![0] as { detail: string };
    expect(detail.includes("Your friend link and its QR code stop working too")).toBe(says);
    expect(detail).toContain("Justus doesn't tell them.");
  });

  test("the question says that they go on seeing new photos, and has a Cancel", async () => {
    hoisted.confirmAction.mockResolvedValue(false);
    const { host } = await open(CAL);
    blockButton(host)!.click();
    await vi.waitFor(() => expect(hoisted.confirmAction).toHaveBeenCalled());
    const question = hoisted.confirmAction.mock.calls[0]![0] as Record<string, string>;
    expect(question.detail).toContain("They still see new photos in albums you share.");
    expect(question.cancelLabel).toBe("Cancel");
  });

  test.each([
    ["a friend", [], true],
    ["a blocked friend", [{ identity: BEN, name: "Ben B" }], false],
  ])("%s is offered an album to join or not", async (_who, blockedNow, isOffered) => {
    const album = { id: "a", name: "Winter", role: "creator", members: 1, identities: [] };
    const both = { ...album, id: "b", members: 2, identities: [{ identity: BEN, key: "k" }] };
    hoisted.folders.mockResolvedValue([
      null,
      { folders: [album, both], archived: [], asks: [], offers: [] },
    ]);
    const { host } = await open(BEN, blockedNow);
    const { foldersActor, folders } = await import("../machines/folders-machine");
    folders.refresh();
    await vi.waitFor(() => expect(foldersActor.snapshot().context.folders).toHaveLength(2));
    await vi.waitFor(() => expect(host.querySelector("[data-friend-shared]")).not.toBeNull());
    expect(host.querySelector("[data-friend-addable]") !== null).toBe(isOffered);
  });

  test.each([
    ["fails", () => Promise.reject(new Error("no answer"))],
    ["takes long", () => new Promise(() => {})],
  ])("Block still asks to confirm when reading who has the link %s", async (_how, read) => {
    hoisted.confirmAction.mockResolvedValue(true);
    hoisted.linkHolders.mockImplementation(read);
    const { host } = await open(BEN);
    blockButton(host)!.click();
    await vi.waitFor(() => expect(hoisted.blocksAdd).toHaveBeenCalled(), { timeout: 3_000 });
  });

  test("asking to block makes no friend link", async () => {
    hoisted.confirmAction.mockResolvedValue(false);
    const { host } = await open(CAL);
    blockButton(host)!.click();
    await vi.waitFor(() => expect(hoisted.confirmAction).toHaveBeenCalled());
    // The backend makes the link when it is asked for one.
    expect(hoisted.link).not.toHaveBeenCalled();
  });

  test("confirming Block writes the person to the blocked list", async () => {
    hoisted.confirmAction.mockResolvedValue(true);
    const { host, blocksActor } = await open(CAL);
    blockButton(host)!.click();
    await vi.waitFor(() => expect(hoisted.blocksAdd).toHaveBeenCalledWith(CAL, "Someone"));
    await blocksActor.settled();
  });

  test("Unblock takes the person off the list without asking", async () => {
    const { host, blocksActor } = await open(BEN, [{ identity: BEN, name: "Ben B" }]);
    blockButton(host)!.click();
    await blocksActor.settled();
    expect(hoisted.confirmAction).not.toHaveBeenCalled();
    expect(hoisted.blocksRemove).toHaveBeenCalledWith(BEN);
  });
});

describe("friend sheet Report", () => {
  beforeEach(() => {
    syncStatus = null;
  });

  const withMember = (identity: string) => {
    syncStatus = {
      folder: { id: "f1" },
      members: [{ identity, key: "drive-key-ben", name: "Ben B" }],
    };
  };

  test("Report shows when a synced album member matches the person", async () => {
    withMember(BEN);
    const { host } = await open(BEN);
    expect(host.querySelector("[data-friend-report]")).not.toBeNull();
  });

  test("Report is hidden when no album member matches", async () => {
    withMember(BEN);
    const { host } = await open(CAL);
    expect(host.querySelector("[data-friend-report]")).toBeNull();
  });

  test("Report opens the sheet about the person, without a photo", async () => {
    withMember(BEN);
    const { host } = await open(BEN);
    host.querySelector<HTMLButtonElement>("[data-friend-report]")!.click();
    expect(openReportSheet).toHaveBeenCalledWith(
      expect.objectContaining({ folderId: "f1", about: { driveKey: "drive-key-ben" } }),
    );
    expect(vi.mocked(openReportSheet).mock.lastCall?.[0].about).not.toHaveProperty("photoId");
  });
});
