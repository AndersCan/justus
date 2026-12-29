// @vitest-environment happy-dom
import type { FolderSummary } from "@justus/core";
import { html, render } from "lit-html";
import { beforeEach, describe, expect, test, vi } from "vite-plus/test";
import { friendsMachine, type FriendsPort } from "../machines/friends-machine";
import { type FriendAlbum, isOutOfReach } from "../utils/friend-albums";

const hoisted = vi.hoisted(() => ({
  confirmAction: vi.fn(),
  confirmWithCheckbox: vi.fn(),
  gateway: { list: vi.fn(), words: vi.fn() },
}));
vi.mock("../gateway", () => ({ gateway: { friends: hoisted.gateway } }));
vi.mock("./confirm", () => ({
  confirmAction: hoisted.confirmAction,
  confirmWithCheckbox: hoisted.confirmWithCheckbox,
}));

const { friendsSection } = await import("./settings");

const BEN = "b".repeat(64);
const SAM = "a".repeat(64);

const removeButtons = (host: HTMLElement) => [
  ...host.querySelectorAll<HTMLButtonElement>("button[aria-label^='Remove']"),
];

async function mount(
  friends: { identity: string; name: string }[],
  open?: (t: { identity: string; ownName: string }) => void,
  albums: FriendAlbum[] = [],
) {
  const port = {
    list: vi.fn(async () => [null, { friends }]),
    add: vi.fn(),
    words: vi.fn(async () => [
      null,
      {
        words: {
          theirs: "early steel produce clap ocean lamp",
          yours: "maple river stone goat unit zoo",
        },
      },
    ]),
    remove: vi.fn(async () => [null, { removed: true }]),
  };
  const removeMember = vi.fn(async () => [null, {}] as [null, unknown]);
  const actor = friendsMachine.create({ port: port as unknown as FriendsPort, removeMember });
  const host = document.createElement("div");
  document.body.appendChild(host);
  render(
    friendsSection(
      actor,
      (identity, albumsToLeave) =>
        actor.send({ type: "REMOVE", payload: { identity, albums: albumsToLeave } } as never),
      open ?? ((target) => actor.send({ type: "OPEN", payload: { target } } as never)),
      async () => albums,
    ),
    host,
  );
  await actor.settled();
  return { host, port, removeMember };
}

/** The name on a friend's button, without the initials of their badge. */
function nameOn(button: Element): string {
  return button.lastElementChild?.textContent?.trim() ?? "";
}

describe("Settings › Friends", () => {
  beforeEach(() => hoisted.confirmAction.mockReset());

  test("lists friends by name, each with a labelled Remove", async () => {
    const { host } = await mount([
      { identity: SAM, name: "Sam" },
      { identity: BEN, name: "Ben" },
    ]);
    const labels = [...host.querySelectorAll("button[aria-label^='Remove']")].map((b) =>
      b.getAttribute("aria-label"),
    );
    expect(labels).toEqual(["Remove Ben from friends", "Remove Sam from friends"]);
    expect(host.textContent).not.toContain("No friends yet");
  });

  test("with no friends it says how to save one", async () => {
    const { host } = await mount([]);
    expect(host.textContent).toContain("No friends yet.");
    expect([...host.querySelectorAll("button")].map(nameOn)).toEqual(["Add a friend"]);
  });

  test("a confirmed Remove removes that friend and the row goes", async () => {
    hoisted.confirmAction.mockResolvedValue(true);
    const { host, port } = await mount([
      { identity: SAM, name: "Sam" },
      { identity: BEN, name: "Ben" },
    ]);
    removeButtons(host)[0].click();
    await vi.waitFor(() => expect(port.remove).toHaveBeenCalledWith(BEN));
    await vi.waitFor(() => expect(host.textContent).not.toContain("Ben"));
    expect(hoisted.confirmAction.mock.calls[0][0]).toMatchObject({
      title: "Remove Ben from friends?",
      tone: "danger",
    });
  });

  test("keeping the friend removes nothing", async () => {
    hoisted.confirmAction.mockResolvedValue(false);
    const { host, port } = await mount([{ identity: BEN, name: "Ben" }]);
    removeButtons(host)[0].click();
    await vi.waitFor(() => expect(hoisted.confirmAction).toHaveBeenCalled());
    await Promise.resolve();
    expect(port.remove).not.toHaveBeenCalled();
    expect(host.textContent).toContain("Ben");
  });
});

describe("a friend this phone cannot find", () => {
  const album = { id: "s", name: "Summer", role: "creator", members: 2 };
  const withBen = { ...album, identities: [{ key: "bs", identity: BEN }] } as FolderSummary;
  const nobodyRead = { ...album, identities: [] } as unknown as FolderSummary;

  test.each([
    { met: [], folders: [], isOut: true, when: "came along to a new phone" },
    { met: [BEN], folders: [], isOut: false, when: "came by a friend link" },
    { met: [], folders: [withBen], isOut: false, when: "shares an album" },
    {
      met: [],
      folders: [nobodyRead],
      isOut: false,
      when: "may be in an album that is not read yet",
    },
    { met: undefined, folders: [], isOut: false, when: "was not looked up yet" },
  ])("$isOut when the friend $when", ({ met, folders, isOut }) => {
    expect(isOutOfReach({ identity: BEN, met, folders, archived: [] })).toBe(isOut);
  });
});

describe("Settings › Friends in albums you run", () => {
  const summer = { id: "s", name: "Summer", keys: ["bs"] };
  const winter = { id: "w", name: "Winter", keys: ["bw"] };

  beforeEach(() => {
    hoisted.confirmWithCheckbox.mockReset();
    hoisted.confirmAction.mockReset();
  });

  test("the box names the albums, and ticking it takes the friend out of each", async () => {
    hoisted.confirmWithCheckbox.mockResolvedValue({ ok: true, checked: true });
    const { host, removeMember } = await mount([{ identity: BEN, name: "Ben" }], undefined, [
      summer,
      winter,
    ]);
    removeButtons(host)[0].click();
    await vi.waitFor(() => expect(removeMember).toHaveBeenCalledTimes(2));
    expect(removeMember.mock.calls).toEqual([
      ["s", "bs"],
      ["w", "bw"],
    ]);
    expect(hoisted.confirmWithCheckbox.mock.calls[0][0]).toMatchObject({
      checkboxLabel: "Also remove Ben from Summer and Winter",
    });
    expect(hoisted.confirmAction).not.toHaveBeenCalled();
  });

  test("leaving the box unticked removes the friend and no album member", async () => {
    hoisted.confirmWithCheckbox.mockResolvedValue({ ok: true, checked: false });
    const { host, port, removeMember } = await mount([{ identity: BEN, name: "Ben" }], undefined, [
      summer,
    ]);
    removeButtons(host)[0].click();
    await vi.waitFor(() => expect(port.remove).toHaveBeenCalledWith(BEN));
    await vi.waitFor(() => expect(host.textContent).not.toContain("Ben"));
    expect(removeMember).not.toHaveBeenCalled();
  });

  test("Keep removes nothing", async () => {
    hoisted.confirmWithCheckbox.mockResolvedValue({ ok: false, checked: false });
    const { host, port } = await mount([{ identity: BEN, name: "Ben" }], undefined, [summer]);
    removeButtons(host)[0].click();
    await vi.waitFor(() => expect(hoisted.confirmWithCheckbox).toHaveBeenCalled());
    await Promise.resolve();
    expect(port.remove).not.toHaveBeenCalled();
  });

  test("a line says which albums are being changed, and the buttons wait", async () => {
    hoisted.confirmWithCheckbox.mockResolvedValue({ ok: true, checked: true });
    const { host, removeMember } = await mount([{ identity: BEN, name: "Ben" }], undefined, [
      summer,
    ]);
    let finish: (v: [null, unknown]) => void = () => {};
    removeMember.mockImplementation(() => new Promise((r) => (finish = r)) as never);
    removeButtons(host)[0].click();
    await vi.waitFor(() =>
      expect(host.querySelector("[role=status]")?.textContent).toContain(
        "Removing Ben from Summer",
      ),
    );
    expect(
      [...host.querySelectorAll<HTMLButtonElement>("li button")].every((b) => b.disabled),
    ).toBe(true);
    finish([null, {}]);
    await vi.waitFor(() => expect(host.querySelector("[role=status]")).toBeNull());
  });
});

describe("Settings › Friends while removing", () => {
  test("Remove buttons are disabled until the removal finishes", async () => {
    hoisted.confirmAction.mockResolvedValue(true);
    let finish: (v: unknown) => void = () => {};
    const { host, port } = await mount([
      { identity: SAM, name: "Sam" },
      { identity: BEN, name: "Ben" },
    ]);
    port.remove.mockImplementation(() => new Promise((r) => (finish = r)) as never);
    removeButtons(host)[0].click();
    await vi.waitFor(() =>
      expect(
        [...host.querySelectorAll<HTMLButtonElement>("li button")].every((b) => b.disabled),
      ).toBe(true),
    );
    finish([null, { removed: true }]);
    await vi.waitFor(() => expect(host.textContent).not.toContain("Ben"));
    expect(
      [...host.querySelectorAll<HTMLButtonElement>("li button")].every((b) => !b.disabled),
    ).toBe(true);
  });
});

describe("Settings › Friends open the sheet", () => {
  test("tapping a name calls open with that friend", async () => {
    const open = vi.fn();
    const { host } = await mount([{ identity: SAM, name: "Sam" }], open);
    host.querySelector<HTMLButtonElement>("[data-friend-open]")!.click();
    expect(open).toHaveBeenCalledWith({ identity: SAM, ownName: "Sam" });
  });

  test("the sheet opens titled with the name and Close returns focus to it", async () => {
    hoisted.gateway.list.mockResolvedValue([null, { friends: [{ identity: SAM, name: "Sam" }] }]);
    hoisted.gateway.words.mockResolvedValue([
      null,
      {
        words: {
          theirs: "early steel produce clap ocean lamp",
          yours: "maple river stone goat unit zoo",
        },
      },
    ]);
    vi.resetModules();
    const { friendsSection } = await import("./settings");
    const { friendSheetView } = await import("./friend-sheet");
    const { friendsActor } = await import("../machines/friends-machine");
    await friendsActor.settled();
    const host = document.createElement("div");
    document.body.append(host);
    render(html`${friendsSection()}${friendSheetView()}`, host);
    const sam = host.querySelector<HTMLButtonElement>("[data-friend-open]")!;
    sam.click();
    await vi.waitFor(() =>
      expect(host.querySelector("[data-friend-words]")?.textContent).toBe(
        "early steel produce clap ocean lamp",
      ),
    );
    expect(host.querySelector("dialog")!.textContent).toContain("Sam");
    host.querySelector<HTMLButtonElement>("dialog [data-dismiss]")!.click();
    await vi.waitFor(() =>
      expect(document.activeElement).toBe(host.querySelector("[data-friend-open]")),
    );
  });

  test("renaming re-sorts the list and focus returns to the renamed friend", async () => {
    hoisted.gateway.list.mockResolvedValue([
      null,
      {
        friends: [
          { identity: BEN, name: "Ben" },
          { identity: SAM, name: "Sam" },
        ],
      },
    ]);
    hoisted.gateway.words.mockResolvedValue([
      null,
      {
        words: {
          theirs: "early steel produce clap ocean lamp",
          yours: "maple river stone goat unit zoo",
        },
      },
    ]);
    (hoisted.gateway as Record<string, unknown>).rename = vi.fn(async () => [
      null,
      { friend: { identity: SAM, name: "Abe" } },
    ]);
    vi.resetModules();
    const { friendsSection } = await import("./settings");
    const { friendSheetView } = await import("./friend-sheet");
    const { friendsActor } = await import("../machines/friends-machine");
    await friendsActor.settled();
    const host = document.createElement("div");
    document.body.append(host);
    render(html`${friendsSection()}${friendSheetView()}`, host);
    const sam = () =>
      [...host.querySelectorAll<HTMLButtonElement>("[data-friend-open]")].find((b) =>
        ["Sam", "Abe"].includes(nameOn(b)),
      )!;
    sam().click();
    await vi.waitFor(() => expect(host.querySelector("[data-friend-primary]")).not.toBeNull());
    host.querySelector<HTMLButtonElement>("[data-friend-primary]")!.click();
    const input = await vi.waitFor(() =>
      host.querySelector<HTMLInputElement>("[data-friend-name]")!,
    );
    input.value = "Abe";
    input.dispatchEvent(new Event("input"));
    input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter" }));
    await vi.waitFor(() =>
      expect([...host.querySelectorAll("[data-friend-open]")].map(nameOn)).toEqual(["Abe", "Ben"]),
    );
    await vi.waitFor(() => expect(nameOn(document.activeElement!)).toBe("Abe"));
  });

  test("name buttons are disabled while removing", async () => {
    hoisted.confirmAction.mockResolvedValue(true);
    const { host, port } = await mount([{ identity: SAM, name: "Sam" }]);
    port.remove.mockImplementation(() => new Promise(() => {}) as never);
    removeButtons(host)[0].click();
    await vi.waitFor(() =>
      expect(host.querySelector<HTMLButtonElement>("[data-friend-open]")!.disabled).toBe(true),
    );
  });
});
