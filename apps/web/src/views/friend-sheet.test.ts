// @vitest-environment happy-dom
import { beforeEach, describe, expect, test, vi } from "vite-plus/test";
import { html, render } from "lit-html";
import type { FolderSummary } from "@justus/core";
import type { PeersPart } from "./friend-sheet";

const hoisted = vi.hoisted(() => ({
  list: vi.fn(),
  rename: vi.fn(),
  words: vi.fn(),
  folders: vi.fn(),
  offerAlbum: vi.fn(),
}));
vi.mock("./toast", () => ({ toast: vi.fn() }));
vi.mock("../gateway", () => ({
  gateway: {
    folders: hoisted.folders,
    offerAlbum: hoisted.offerAlbum,
    friends: {
      list: hoisted.list,
      add: vi.fn(),
      rename: hoisted.rename,
      remove: vi.fn(),
      words: hoisted.words,
    },
  },
}));

beforeEach(() => {
  hoisted.words.mockReset().mockResolvedValue([null, {}]);
  hoisted.folders.mockReset().mockResolvedValue([null, { folders: [], archived: [] }]);
  hoisted.offerAlbum.mockReset().mockResolvedValue([null, { ok: true }]);
});

const BEN = "b".repeat(64);
const CAL = "c".repeat(64);

async function open(identity: string, ownName = "Someone", joinedAs?: string) {
  hoisted.list.mockResolvedValue([null, { friends: [{ identity: BEN, name: "Ben B" }] }]);
  vi.resetModules();
  const { friendSheetView } = await import("./friend-sheet");
  const { friendsActor, friends } = await import("../machines/friends-machine");
  await friendsActor.settled();
  friends.open({ identity, ownName, joinedAs });
  const host = document.createElement("div");
  render(friendSheetView(), host);
  return { host, friendsActor };
}

describe("friend sheet join name", () => {
  function joinedAsOf(host: HTMLElement) {
    return host.querySelector("[data-joined-as]")?.textContent?.trim();
  }

  test("somebody with a new name also shows the name they joined with", async () => {
    const { host } = await open(CAL, "Cal B", "Cal");
    expect(host.querySelector("h3")?.textContent).toBe("Cal B");
    expect(joinedAsOf(host)).toBe("Joined this album as Cal");
  });

  test("a friend saved under another name shows the name they joined with", async () => {
    const { host } = await open(BEN, "Benjamin", "Benjamin");
    expect(joinedAsOf(host)).toBe("Joined this album as Benjamin");
  });

  test("no line when the name is the same, or when the sheet was not opened from an album", async () => {
    expect(joinedAsOf((await open(CAL, "Cal", "Cal")).host)).toBeUndefined();
    expect(joinedAsOf((await open(CAL, "Cal")).host)).toBeUndefined();
  });
});

describe("friend sheet Rename", () => {
  test("a saved friend gets Rename as the primary button, and no Add", async () => {
    const { host } = await open(BEN);
    const primary = host.querySelector("[data-friend-primary]");
    expect(primary?.textContent?.trim()).toBe("Rename");
    expect(host.textContent).not.toContain("Add to friends");
  });

  test("someone who is not a friend gets Add to friends and no Rename", async () => {
    const { host } = await open(CAL);
    const primary = host.querySelector("[data-friend-primary]");
    expect(primary?.textContent?.trim()).toBe("Add to friends");
    expect(host.textContent).not.toContain("Rename");
  });

  test("tapping Rename opens the name field with the saved name", async () => {
    const { host, friendsActor } = await open(BEN);
    (host.querySelector("[data-friend-primary]") as HTMLButtonElement).click();
    await friendsActor.settled();
    const input = host.querySelector<HTMLInputElement>("[data-friend-name]");
    expect(input?.value).toBe("Ben B");
  });

  test("Escape while saving keeps the sheet and the draft", async () => {
    hoisted.rename.mockReturnValue(new Promise(() => {}));
    const { host, friendsActor } = await open(BEN);
    document.body.append(host);
    (host.querySelector("[data-friend-primary]") as HTMLButtonElement).click();
    await friendsActor.settled();
    const input = host.querySelector<HTMLInputElement>("[data-friend-name]")!;
    input.value = "Benny";
    input.dispatchEvent(new Event("input", { bubbles: true }));
    await friendsActor.settled();
    (host.querySelector(".ui-btn-primary:not([disabled])") as HTMLButtonElement).click();
    await vi.waitFor(() =>
      expect(host.querySelector("[data-friend-name]")?.hasAttribute("disabled")).toBe(true),
    );
    host.querySelector("dialog")!.dispatchEvent(new Event("cancel", { cancelable: true }));
    await Promise.resolve();
    expect(host.querySelector("dialog")).not.toBeNull();
    expect(host.querySelector<HTMLInputElement>("[data-friend-name]")?.value).toBe("Benny");
    host.remove();
  });
});

describe("friend sheet as a dialog", () => {
  async function openFrom(identity = BEN) {
    hoisted.list.mockResolvedValue([null, { friends: [{ identity: BEN, name: "Ben B" }] }]);
    vi.resetModules();
    const { friendSheetView, rememberFocus } = await import("./friend-sheet");
    const { friendsActor, friends } = await import("../machines/friends-machine");
    await friendsActor.settled();
    // A tap on a phone does not focus the row: the row is not the focused element.
    const row = document.createElement("button");
    document.body.append(row);
    rememberFocus(row);
    friends.open({ identity, ownName: "Someone" });
    const host = document.createElement("div");
    document.body.append(host);
    render(friendSheetView(), host);
    await Promise.resolve();
    await Promise.resolve();
    return { host, row, friendsActor };
  }
  const cancel = (host: HTMLElement) =>
    host.querySelector("dialog")!.dispatchEvent(new Event("cancel", { cancelable: true }));
  const tapOutside = (host: HTMLElement) => {
    const d = host.querySelector("dialog")!;
    d.dispatchEvent(new Event("pointerdown", { bubbles: true }));
    d.dispatchEvent(new Event("click", { bubbles: true }));
  };

  test("opens with focus on the primary button", async () => {
    const { host } = await openFrom();
    expect(document.activeElement).toBe(host.querySelector("[data-friend-primary]"));
    document.body.replaceChildren();
  });

  test("for someone who is not a friend, opens with focus on Add to friends", async () => {
    const { host } = await openFrom(CAL);
    const primary = host.querySelector("[data-friend-primary]");
    expect(primary?.textContent?.trim()).toBe("Add to friends");
    expect(document.activeElement).toBe(primary);
    document.body.replaceChildren();
  });

  test("Escape closes it and focus goes back to the row that opened it", async () => {
    const { host, row, friendsActor } = await openFrom();
    cancel(host);
    await friendsActor.settled();
    await vi.waitFor(() => expect(host.querySelector("dialog")).toBeNull());
    await Promise.resolve();
    expect(document.activeElement).toBe(row);
    document.body.replaceChildren();
  });

  test("Rename puts focus in the name field with the name selected", async () => {
    const { host, friendsActor } = await openFrom();
    (host.querySelector("[data-friend-primary]") as HTMLButtonElement).click();
    await friendsActor.settled();
    await Promise.resolve();
    const input = host.querySelector<HTMLInputElement>("[data-friend-name]")!;
    expect(document.activeElement).toBe(input);
    expect([input.selectionStart, input.selectionEnd]).toEqual([0, "Ben B".length]);
    document.body.replaceChildren();
  });

  test("a tap outside while naming closes it and drops the draft", async () => {
    const { host, friendsActor } = await openFrom();
    (host.querySelector("[data-friend-primary]") as HTMLButtonElement).click();
    await friendsActor.settled();
    tapOutside(host);
    await friendsActor.settled();
    await vi.waitFor(() => expect(host.querySelector("dialog")).toBeNull());
    document.body.replaceChildren();
  });

  test("a failed save puts focus back in the name field", async () => {
    let fail: (v: unknown) => void = () => {};
    hoisted.rename.mockReturnValue(new Promise((r) => (fail = r)));
    const { host, friendsActor } = await openFrom();
    (host.querySelector("[data-friend-primary]") as HTMLButtonElement).click();
    await friendsActor.settled();
    const input = host.querySelector<HTMLInputElement>("[data-friend-name]")!;
    input.value = "Benny";
    input.dispatchEvent(new Event("input", { bubbles: true }));
    await friendsActor.settled();
    (host.querySelector(".ui-btn-primary:not([disabled])") as HTMLButtonElement).click();
    await vi.waitFor(() => expect(input.disabled).toBe(true));
    // Browsers drop focus from a control that becomes disabled.
    const sink = document.createElement("button");
    document.body.append(sink);
    sink.focus();
    sink.remove();
    expect(input.contains(document.activeElement)).toBe(false);
    fail([{ code: "X", message: "disk full" }, null]);
    await friendsActor.settled();
    await vi.waitFor(() => expect(input.disabled).toBe(false));
    await Promise.resolve();
    expect(document.activeElement).toBe(host.querySelector("[data-friend-name]"));
    document.body.replaceChildren();
  });
});

describe("friend sheet matching words", () => {
  const WORDS = "early steel produce clap ocean lamp";
  const wordsOf = (host: HTMLElement) =>
    host.querySelector("[data-friend-words]")?.textContent?.trim();
  /** The label above the ID. */
  function label(host: HTMLElement) {
    return host.querySelector("[data-friend-words]")?.previousElementSibling?.textContent?.trim();
  }

  test("a saved friend shows Check it's Ben B, the words and the sentence", async () => {
    hoisted.words.mockResolvedValue([
      null,
      { words: { theirs: WORDS, yours: "maple river stone goat unit zoo" } },
    ]);
    const { host } = await open(BEN);
    await vi.waitFor(() => expect(wordsOf(host)).toBe(WORDS));
    expect(host.textContent).toContain("Check it's Ben B");
    expect(label(host)).toBe("Ben B's ID");
    // Only one ID on the sheet, so nobody compares the wrong one (#1675).
    expect(host.textContent).not.toContain("maple river stone goat unit zoo");
    expect(host.textContent).toContain(
      "Ask Ben B to open Settings and read out “Your ID”. Not the same? Then it isn't Ben B.",
    );
  });

  test("a person with no name gets the unnamed lines", async () => {
    hoisted.words.mockResolvedValue([
      null,
      { words: { theirs: WORDS, yours: "maple river stone goat unit zoo" } },
    ]);
    for (const ownName of ["", "Unknown device"]) {
      const { host } = await open(CAL, ownName);
      await vi.waitFor(() => expect(wordsOf(host)).toBe(WORDS));
      expect(host.textContent).toContain("Check who this is");
      expect(label(host)).toBe("Their ID");
      expect(host.textContent).toContain(
        "Ask them to open Settings and read out “Your ID”. Not the same? Then it isn't who you think.",
      );
      expect(host.textContent).not.toContain("Check it's");
    }
  });

  test("when the words fail there is no block and the buttons stay", async () => {
    hoisted.words.mockResolvedValue([new Error("old backend"), null]);
    const quiet = vi.spyOn(console, "error").mockImplementation(() => {});
    const { host, friendsActor } = await open(CAL);
    await friendsActor.settled();
    quiet.mockRestore();
    expect(host.querySelector("[data-friend-words]")).toBeNull();
    expect(host.textContent).not.toContain("Check");
    expect(host.querySelector("[data-friend-primary]")?.textContent?.trim()).toBe("Add to friends");
  });

  test("while naming, the words sit above the Name field and focus is on the field", async () => {
    hoisted.words.mockResolvedValue([
      null,
      { words: { theirs: WORDS, yours: "maple river stone goat unit zoo" } },
    ]);
    const { host, friendsActor } = await open(CAL, "Cal");
    document.body.append(host);
    await friendsActor.settled();
    (host.querySelector("[data-friend-primary]") as HTMLButtonElement).click();
    await friendsActor.settled();
    await Promise.resolve();
    const words = host.querySelector("[data-friend-words]")!;
    const input = host.querySelector<HTMLInputElement>("[data-friend-name]")!;
    expect(words.compareDocumentPosition(input) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(document.activeElement).toBe(input);
    host.remove();
  });
});

describe("friend sheet albums", () => {
  function album(extra: Partial<FolderSummary>): FolderSummary {
    return {
      id: "a",
      name: "Summer",
      role: "creator",
      shareKey: "s",
      driveKey: "d",
      members: 1,
      addedAt: 0,
      ...extra,
    };
  }
  const SUMMER = album({
    id: "summer",
    name: "Summer",
    members: 2,
    identities: [{ key: "k1", identity: BEN }],
  });
  const WINTER = album({ id: "winter", name: "Winter" });

  async function openWith(folders: FolderSummary[], identity = BEN) {
    hoisted.folders.mockResolvedValue([null, { folders, archived: [] }]);
    const result = await open(identity);
    document.body.append(result.host);
    const { folders: foldersApi, foldersActor } = await import("../machines/folders-machine");
    foldersApi.refresh();
    await vi.waitFor(() => expect(foldersActor.snapshot().context.folders).toEqual(folders));
    await Promise.resolve();
    return result;
  }
  const names = (host: HTMLElement, hook: string) =>
    [...host.querySelectorAll(`[${hook}] li`)].map((li) => li.textContent?.trim());

  test("a saved friend sees the albums shared and the ones to add them to", async () => {
    const { host } = await openWith([SUMMER, WINTER]);
    expect(names(host, "data-friend-shared")).toEqual(["Summer"]);
    expect(names(host, "data-friend-addable")).toEqual(["Winter"]);
    expect(host.textContent).toContain("Albums you share with Ben B");
    expect(host.textContent).toContain("Add Ben B to");
    host.remove();
  });

  test("someone who is not saved sees no albums", async () => {
    const { host } = await openWith([SUMMER, WINTER], CAL);
    expect(host.querySelector("[data-friend-albums]")).toBeNull();
    host.remove();
  });

  test("with nothing shared and nothing to add there is no heading", async () => {
    const { host } = await openWith([album({ role: "member", members: 3 })]);
    expect(host.querySelector("h4")).toBeNull();
    expect(host.querySelector("[data-friend-albums]")).toBeNull();
    host.remove();
  });

  test("with only an album to add him to, there is no shared heading", async () => {
    const { host } = await openWith([WINTER]);
    expect([...host.querySelectorAll("h4")].map((h) => h.textContent?.trim())).toEqual([
      "Add Ben B to",
    ]);
    host.remove();
  });

  test("an archived album he is in is listed as shared", async () => {
    const old = album({ id: "old", name: "Old", identities: [{ key: "k", identity: BEN }] });
    const { host } = await openWith([]);
    hoisted.folders.mockResolvedValue([null, { folders: [], archived: [old] }]);
    const { folders } = await import("../machines/folders-machine");
    folders.refresh();
    await vi.waitFor(() => expect(names(host, "data-friend-shared")).toEqual(["Old"]));
    host.remove();
  });

  test("each album button is named for the screen reader with him and the album", async () => {
    const { host } = await openWith([WINTER]);
    const button = host.querySelector("[data-friend-addable] button");
    expect(button?.getAttribute("aria-label")).toBe("Add Ben B to Winter");
    host.remove();
  });

  test("an album where he is invited, or one person is not read yet, is not offered", async () => {
    const invited = album({
      id: "i",
      name: "Invited",
      members: 2,
      identities: [{ key: "k", identity: CAL }],
      invitedFriends: [{ identity: BEN, name: "Ben B" } as never],
    });
    const unread = album({
      id: "u",
      name: "Unread",
      members: 3,
      identities: [{ key: "k", identity: CAL }],
    });
    const read = album({
      id: "r",
      name: "Read",
      members: 2,
      identities: [{ key: "k", identity: CAL }],
    });
    const { host } = await openWith([invited, unread, read]);
    expect(names(host, "data-friend-addable")).toEqual(["Read"]);
    host.remove();
  });

  test("opening the sheet asks for the album list again", async () => {
    await openWith([WINTER]);
    const before = hoisted.folders.mock.calls.length;
    const { rememberFocus } = await import("./friend-sheet");
    rememberFocus(document.createElement("button"));
    await vi.waitFor(() => expect(hoisted.folders.mock.calls.length).toBeGreaterThan(before));
    document.body.replaceChildren();
  });

  test("a push that puts him in the album moves it to the shared list", async () => {
    const { host } = await openWith([WINTER]);
    expect(names(host, "data-friend-addable")).toEqual(["Winter"]);
    const joined = album({
      id: "winter",
      name: "Winter",
      members: 2,
      identities: [{ key: "k", identity: BEN }],
    });
    hoisted.folders.mockResolvedValue([null, { folders: [joined], archived: [] }]);
    const { folders } = await import("../machines/folders-machine");
    folders.refresh();
    await vi.waitFor(() => expect(names(host, "data-friend-shared")).toEqual(["Winter"]));
    expect(host.querySelector("[data-friend-addable]")).toBeNull();
    host.remove();
  });

  test("tapping an album closes the sheet and opens Add a friend with him ticked", async () => {
    const { host, friendsActor } = await openWith([WINTER]);
    const { addFriendSheetView } = await import("./add-friend-sheet");
    const addHost = document.createElement("div");
    document.body.append(addHost);
    render(addFriendSheetView(), addHost);
    const { rememberFocus } = await import("./friend-sheet");
    rememberFocus(document.body.appendChild(document.createElement("button")));
    host.querySelector<HTMLButtonElement>("[data-friend-addable] button")!.click();
    await friendsActor.settled();
    await vi.waitFor(() => expect(host.querySelector("dialog")).toBeNull());
    await vi.waitFor(() => expect(addHost.querySelector("dialog")).not.toBeNull());
    const box = addHost.querySelector<HTMLInputElement>("input[type=checkbox]")!;
    expect(box.checked).toBe(true);
    expect(addHost.textContent).toContain("Winter");
    const roles = [...addHost.querySelectorAll<HTMLButtonElement>("button.ui-btn-primary")];
    expect(roles.map((b) => [b.textContent?.replace(/\s+/g, " ").trim(), b.disabled])).toEqual([
      ["Add Ben B, can only look", false],
      ["Add Ben B, can add photos and videos", false],
    ]);
    host.remove();
    addHost.remove();
  });
});

describe("friend sheet Peers page part", () => {
  function must<T>(value: T | null | undefined): T {
    if (value === undefined || value === null) throw new Error("expected an element");
    return value;
  }

  function peersPart(): PeersPart {
    return {
      connection: html`<p data-peers-connection></p>`,
      remove: html`<button data-peers-remove type="button"></button>`,
    };
  }

  async function openOnPeers(part: () => PeersPart) {
    hoisted.list.mockResolvedValue([null, { friends: [{ identity: BEN, name: "Ben B" }] }]);
    vi.resetModules();
    const { friendSheetView } = await import("./friend-sheet");
    const { friendsActor, friends } = await import("../machines/friends-machine");
    await friendsActor.settled();
    friends.open({ identity: BEN, ownName: "Someone" });
    const host = document.createElement("div");
    render(friendSheetView({ peersPart: part }), host);
    return { host, friendsActor, friends };
  }

  test("the connection sits under the title, above the rows, and the remove row shows", async () => {
    const { host } = await openOnPeers(peersPart);
    const title = must(host.querySelector("h3"));
    const connection = must(host.querySelector("[data-peers-connection]"));
    const primary = must(host.querySelector("[data-friend-primary]"));
    const remove = must(host.querySelector("[data-peers-remove]"));
    expect(
      title.compareDocumentPosition(connection) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeGreaterThan(0);
    expect(
      connection.compareDocumentPosition(primary) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeGreaterThan(0);
    expect(host.contains(remove)).toBe(true);
    host.remove();
  });

  test("without peersPart, neither the connection nor the remove row shows", async () => {
    const { host } = await open(BEN);
    expect(host.querySelectorAll("[data-peers-connection], [data-peers-remove]")).toHaveLength(0);
    host.remove();
  });

  test("while naming the friend, neither the connection nor the remove row shows", async () => {
    const { host, friendsActor, friends } = await openOnPeers(peersPart);
    expect(host.querySelectorAll("[data-peers-connection]")).toHaveLength(1);
    friends.rename();
    await friendsActor.settled();
    expect(host.querySelectorAll("input")).not.toHaveLength(0);
    expect(host.querySelectorAll("[data-peers-connection], [data-peers-remove]")).toHaveLength(0);
    host.remove();
  });
});
