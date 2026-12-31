// @vitest-environment happy-dom
import { beforeEach, describe, expect, test, vi } from "vite-plus/test";
import { render } from "lit-html";
import type { Friend, Peer } from "@justus/core";
import { copy } from "../../copy/copy";
import { personBadge } from "../person-badge";

const hoisted = vi.hoisted(() => ({ folders: vi.fn() }));
vi.mock("../../gateway", () => ({ gateway: { folders: hoisted.folders } }));

const BEN = "b".repeat(64);
const CAL = "c".repeat(64);
const DAN = "d".repeat(64);

interface FriendOptions {
  name: string;
}

function friend(identity: string, options: FriendOptions): Friend {
  return { identity, name: options.name };
}

function peer(id: string): Peer {
  return { id, name: "", albums: [], link: { state: "looking" } };
}

function one<E extends Element>(root: ParentNode, selector: string): E {
  const found = root.querySelector<E>(selector) ?? undefined;
  if (found === undefined) throw new Error(`no element for ${selector}`);
  return found;
}

function show(view: unknown) {
  const host = document.createElement("div");
  render(view, host);
  return host;
}

function normal(text: string | undefined) {
  return text?.replace(/\s+/g, " ").trim();
}

describe("friendsAlone", () => {
  async function load() {
    const { friendsAlone } = await import("./friends-alone");
    return friendsAlone;
  }

  test("drops a friend who is a peer's id", async () => {
    const friendsAlone = await load();
    const saved = [friend(BEN, { name: "Ben" }), friend(CAL, { name: "Cal" })];
    const alone = friendsAlone(saved, { peers: [peer(BEN)], isBlocked: () => false });
    expect(alone.map(({ identity }) => identity)).toEqual([CAL]);
  });

  test("drops a friend who is blocked", async () => {
    const friendsAlone = await load();
    const saved = [friend(BEN, { name: "Ben" }), friend(CAL, { name: "Cal" })];
    const alone = friendsAlone(saved, { peers: [], isBlocked: (id) => id === CAL });
    expect(alone.map(({ identity }) => identity)).toEqual([BEN]);
  });

  test("keeps the rest in the order of the saved friends", async () => {
    const friendsAlone = await load();
    const saved = [
      friend(DAN, { name: "Dan" }),
      friend(BEN, { name: "Ben" }),
      friend(CAL, { name: "Cal" }),
    ];
    const alone = friendsAlone(saved, { peers: [peer(BEN)], isBlocked: () => false });
    expect(alone.map(({ identity }) => identity)).toEqual([DAN, CAL]);
  });
});

describe("friendRow", () => {
  async function load() {
    const { friendRow } = await import("./friends-alone");
    return friendRow;
  }

  test("the li carries the identity as data-friend", async () => {
    const friendRow = await load();
    const host = show(
      friendRow(friend(BEN, { name: "Ben" }), {
        status: "No album",
        isDisabled: false,
        open: () => {},
      }),
    );
    expect(one(host, "li").getAttribute("data-friend")).toBe(BEN);
  });

  test("a tap calls open with the identity", async () => {
    const friendRow = await load();
    const open = vi.fn();
    const host = show(
      friendRow(friend(BEN, { name: "Ben" }), { status: "No album", isDisabled: false, open }),
    );
    one<HTMLButtonElement>(host, "button").click();
    expect(open).toHaveBeenCalledWith(BEN);
  });

  test("isDisabled disables the button", async () => {
    const friendRow = await load();
    const host = show(
      friendRow(friend(BEN, { name: "Ben" }), {
        status: "No album",
        isDisabled: true,
        open: () => {},
      }),
    );
    expect(one<HTMLButtonElement>(host, "button").disabled).toBe(true);
  });

  test("the row shows the badge, the name, the status and the chevron", async () => {
    const friendRow = await load();
    const host = show(
      friendRow(friend(BEN, { name: "Ben" }), {
        status: "No album",
        isDisabled: false,
        open: () => {},
      }),
    );
    const badge = show(personBadge({ name: "Ben", identity: BEN, size: "ui-avatar-sm" }));
    expect(normal(one(host, "button").textContent)).toBe(
      normal(`${badge.textContent} Ben No album ›`),
    );
    expect(host.textContent).not.toContain(copy("settings_friends.out_of_reach", { name: "Ben" }));
  });
});

describe("outOfReachLine", () => {
  const benFriend = friend(BEN, { name: "Ben" });

  async function freshFolders() {
    vi.resetModules();
    const { outOfReachLine } = await import("./friends-alone");
    const { folders } = await import("../../machines/folders-machine");
    return { outOfReachLine, folders };
  }

  /** Waits until the album list is read, so an empty list means nobody has an album. */
  async function readAlbums(state: () => string) {
    await vi.waitFor(() => {
      const current = state();
      expect(current === "albumsNotLoaded" || current === "loadingAlbums").toBe(false);
    });
  }

  beforeEach(() => {
    hoisted.folders.mockReset();
  });

  test("shows the line when the albums are read and nobody finds the friend", async () => {
    hoisted.folders.mockResolvedValue([undefined, { folders: [], archived: [] }]);
    const { outOfReachLine, folders } = await freshFolders();
    folders.refresh();
    await readAlbums(folders.state);
    const host = show(outOfReachLine(benFriend, { met: [] }));
    expect(normal(one(host, "[data-out-of-reach]").textContent)).toBe(
      normal(copy("settings_friends.out_of_reach", { name: "Ben" })),
    );
  });

  test("shows nothing while the albums are unknown", async () => {
    hoisted.folders.mockReturnValue(new Promise(() => {}));
    const { outOfReachLine, folders } = await freshFolders();
    folders.refresh();
    const host = show(outOfReachLine(benFriend, { met: [] }));
    expect(host.querySelectorAll("[data-out-of-reach]")).toHaveLength(0);
    expect(normal(host.textContent)).toBe("");
  });

  test("shows nothing when met is undefined", async () => {
    hoisted.folders.mockResolvedValue([undefined, { folders: [], archived: [] }]);
    const { outOfReachLine, folders } = await freshFolders();
    folders.refresh();
    await readAlbums(folders.state);
    const host = show(outOfReachLine(benFriend, { met: undefined }));
    expect(host.querySelectorAll("[data-out-of-reach]")).toHaveLength(0);
  });

  test("shows nothing when met has the friend", async () => {
    hoisted.folders.mockResolvedValue([undefined, { folders: [], archived: [] }]);
    const { outOfReachLine, folders } = await freshFolders();
    folders.refresh();
    await readAlbums(folders.state);
    const host = show(outOfReachLine(benFriend, { met: [BEN] }));
    expect(host.querySelectorAll("[data-out-of-reach]")).toHaveLength(0);
  });
});
