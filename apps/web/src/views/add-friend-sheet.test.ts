// @vitest-environment happy-dom
import { beforeEach, describe, expect, test, vi } from "vite-plus/test";
import { html, render } from "lit-html";
import type { FolderSummary } from "@justus/core";
import { watch } from "@mantaq/lit";
import { people, peopleActor } from "../machines/people-machine";
import { open } from "../machines/router-machine";
import { addFriend } from "../machines/sharing/add-friend";
import { addFriendSheetView } from "./add-friend-sheet";
import { inviteSheet } from "./invite-sheet";
import { toast } from "./toast";

/** A press and release on the dim area: the dialog itself is the target. */
function tapOutside(dialog: Element) {
  dialog.dispatchEvent(new Event("pointerdown", { bubbles: true }));
  dialog.dispatchEvent(new Event("click", { bubbles: true }));
}

vi.mock("./toast", () => ({ toast: vi.fn() }));
vi.mock("../gateway", () => ({
  gateway: {
    friends: {
      list: async () => [null, { friends: [] }],
      add: async (identity: string, name: string) => [null, { friend: { identity, name } }],
    },
    offerAlbum: vi.fn(async () => [null, {}]),
    turnOffInvite: vi.fn(),
    saveInviteLink: vi.fn(async () => [null, { ok: true }]),
  },
}));

const folder = (role: string) =>
  ({
    id: "f1",
    name: "Lisbon trip",
    role,
    invite: { code: "c", owner: "o" },
  }) as unknown as FolderSummary;

const mount = (
  role: string,
  saved: Record<string, string> = {},
  memberIdentities: string[] = [],
) => {
  const host = document.createElement("div");
  document.body.append(host);
  people.openInvite();
  render(
    [
      // The page's button that opens the invite sheet: focus comes back here.
      html`<button data-invite-open>Invite people</button>`,
      watch(peopleActor, ({ context }) =>
        inviteSheet(folder(role), {
          part: context.invitePart,
          myName: "Nils",
          memberIdentities,
          friends: saved,
          requests: [],
          isAlone: true,
        }),
      ),
      addFriendSheetView(),
    ],
    host,
  );
  return host;
};

const button = (host: HTMLElement, text: string) =>
  [...host.querySelectorAll("button")].find(
    (b) =>
      b.textContent?.replace(/\s*›\s*$/, "").trim() === text ||
      b.querySelector("span > span")?.textContent === text,
  );

/** The invite sheet's button that opens the friend picker. */
function friendsListButton(host: HTMLElement) {
  const found = button(host, "Invite from friends list");
  if (!found) throw new Error("the invite sheet has no friends list button");
  return found;
}

/** Closing the picker goes back to the invite sheet it was opened from. */
async function expectBackAtInviteSheet(host: HTMLElement) {
  await vi.waitFor(() => expect(friendsListButton(host)).toBeTruthy());
  expect(host.querySelectorAll("dialog").length).toBe(1);
}

const box = (host: HTMLElement, name: string) =>
  [...host.querySelectorAll<HTMLInputElement>("input[type=checkbox]")].find(
    (i) => i.closest("label")?.textContent?.trim() === name,
  )!;

const primaries = (h: HTMLElement) =>
  [...h.querySelectorAll(".ui-btn-primary")].map((b) => b.textContent!.trim());

beforeEach(() => {
  document.body.replaceChildren();
  addFriend.closePicker();
  people.leavePage("f1");
  open("/sharing/f1");
});

describe("add a friend as a dialog", () => {
  test("closed on another page than an album's People page, it opens no invite sheet", async () => {
    const host = mount("creator", { i1: "Kari" });
    friendsListButton(host).click();
    await vi.waitFor(() => expect(box(host, "Kari")).toBeTruthy());
    open("/settings");
    host.querySelector("dialog")!.dispatchEvent(new Event("cancel", { cancelable: true }));
    expect(peopleActor.snapshot().context.invitePart).toBeUndefined();
  });

  test("focus goes back to the page's Invite button even when the tap did not focus it", async () => {
    const host = mount("creator", { i1: "Kari" });
    const add = friendsListButton(host);
    (document.activeElement as HTMLElement | null)?.blur();
    add.click();
    await vi.waitFor(() => expect(box(host, "Kari")).toBeTruthy());
    host.querySelector("dialog")!.dispatchEvent(new Event("cancel", { cancelable: true }));
    await expectBackAtInviteSheet(host);
    host.querySelector("dialog")!.dispatchEvent(new Event("cancel", { cancelable: true }));
    await vi.waitFor(() => expect(host.querySelector("dialog")).toBeNull());
    await Promise.resolve();
    expect(document.activeElement).toBe(host.querySelector("[data-invite-open]"));
  });

  test("the who-was-asked list puts focus on Close and Escape closes it", async () => {
    const { gateway } = await import("../gateway");
    vi.mocked(gateway.offerAlbum).mockReset();
    vi.mocked(gateway.offerAlbum).mockImplementation(async () => [
      null,
      { ok: true, waiting: true },
    ]);
    const host = mount("creator", { i1: "Kari" });
    friendsListButton(host).click();
    await vi.waitFor(() => expect(box(host, "Kari")).toBeTruthy());
    box(host, "Kari").click();
    await vi.waitFor(() => expect(button(host, "Add Kari, can only look")).toBeTruthy());
    button(host, "Add Kari, can only look")!.click();
    await vi.waitFor(() => expect(host.querySelector("[data-add-friend-primary]")).toBeTruthy());
    await Promise.resolve();
    expect(document.activeElement).toBe(host.querySelector("[data-add-friend-primary]"));
    host.querySelector("dialog")!.dispatchEvent(new Event("cancel", { cancelable: true }));
    await expectBackAtInviteSheet(host);
  });
});

describe("add a friend", () => {
  test("no saved friends: no invite button", () => {
    const host = mount("creator");
    expect(button(host, "Invite from friends list")).toBeUndefined();
  });

  test("every friend already a member: no invite button", () => {
    const host = mount("creator", { i1: "Kari" }, ["i1"]);
    expect(button(host, "Invite from friends list")).toBeUndefined();
  });

  test("one friend: the invite button, and the friend's name is not written out", () => {
    const host = mount("creator", { i1: "Kari" });
    expect(friendsListButton(host).textContent?.trim()).toBe("Invite from friends list");
    expect(host.textContent?.includes("Kari")).toBe(false);
  });

  test("the invite card colours only the button that gives the link, with friends saved or not", () => {
    const host = mount("creator", { i1: "Kari" });
    expect(primaries(host)).toEqual(["Copy invite link"]);
    expect(friendsListButton(host).classList.contains("ui-btn-ghost")).toBe(true);
    document.body.replaceChildren();
    expect(primaries(mount("creator"))).toEqual(["Copy invite link"]);
  });

  test("friend rows in the picker are checkboxes named by the friend", async () => {
    const host = mount("creator", { i1: "Kari", i2: "ole" });
    friendsListButton(host).click();
    await vi.waitFor(() => expect(box(host, "Kari")).toBeTruthy());
    expect(box(host, "ole")).toBeTruthy();
    expect(box(host, "Kari").checked).toBe(false);
  });

  test("the picker says the friends you add see who is in the album", async () => {
    const host = mount("creator", { i1: "Kari" });
    friendsListButton(host).click();
    await vi.waitFor(() => expect(box(host, "Kari")).toBeTruthy());
    expect(
      host
        .querySelector('[data-copy-id="add_friend_sheet.they_see_who_is_in"]')
        ?.textContent?.trim(),
    ).toBe("Before they join, they see the names of the people in “Lisbon trip”.");
  });

  test("role buttons are disabled until someone is ticked and then name who", async () => {
    const host = mount("creator", { i1: "Kari", i2: "ole" });
    friendsListButton(host).click();
    await vi.waitFor(() => expect(box(host, "Kari")).toBeTruthy());
    function disabledLabels() {
      const disabled = [...host.querySelectorAll("dialog button:disabled")];
      return disabled.map((found) => found.textContent?.trim());
    }
    const beforeTicking = ["Add, can only look", "Add, can add photos and videos"];
    expect(disabledLabels()).toEqual(beforeTicking);
    box(host, "Kari").click();
    await vi.waitFor(() => expect(button(host, "Add Kari, can only look")).toBeTruthy());
    box(host, "ole").click();
    await vi.waitFor(() => expect(button(host, "Add Kari and ole, can only look")).toBeTruthy());
    expect((button(host, "Add Kari and ole, can only look") as HTMLButtonElement).disabled).toBe(
      false,
    );
    expect(button(host, "Add Kari and ole, can add photos and videos")).toBeTruthy();
    box(host, "Kari").click();
    box(host, "ole").click();
    await vi.waitFor(() => expect(disabledLabels()).toEqual(beforeTicking));
  });

  test("a member sees no invite button", () => {
    const host = mount("member");
    expect(button(host, "Invite from friends list")).toBeUndefined();
  });

  test("focus moves into the sheet, Escape closes and focus goes to the page's Invite button", async () => {
    const host = mount("creator", { i1: "Kari" });
    const add = friendsListButton(host);
    add.focus();
    add.click();
    await vi.waitFor(() => expect(box(host, "Kari")).toBeTruthy());
    await vi.waitFor(() =>
      expect(host.querySelector("dialog")!.contains(document.activeElement)).toBe(true),
    );
    host.querySelector("dialog")!.dispatchEvent(new Event("cancel", { cancelable: true }));
    await expectBackAtInviteSheet(host);
    host.querySelector("dialog")!.dispatchEvent(new Event("cancel", { cancelable: true }));
    await vi.waitFor(() => expect(host.querySelector("dialog")).toBeNull());
    await Promise.resolve();
    expect(document.activeElement).toBe(host.querySelector("[data-invite-open]"));
  });

  test("ticking two friends asks both and toasts once", async () => {
    const { gateway } = await import("../gateway");
    vi.mocked(gateway.offerAlbum).mockReset();
    vi.mocked(gateway.offerAlbum).mockResolvedValue([null, { ok: true }]);
    vi.mocked(toast).mockClear();
    const host = mount("creator", { i1: "Kari", i2: "ole" });
    friendsListButton(host).click();
    await vi.waitFor(() => expect(box(host, "Kari")).toBeTruthy());
    box(host, "Kari").click();
    box(host, "ole").click();
    await vi.waitFor(() => expect(button(host, "Add Kari and ole, can only look")).toBeTruthy());
    button(host, "Add Kari and ole, can only look")!.click();
    await vi.waitFor(() => expect(gateway.offerAlbum).toHaveBeenCalledTimes(2));
    expect(gateway.offerAlbum).toHaveBeenCalledWith("f1", "i1", "reader");
    expect(gateway.offerAlbum).toHaveBeenCalledWith("f1", "i2", "reader");
    await vi.waitFor(() =>
      expect(toast).toHaveBeenCalledWith("Invited Kari and ole. They can only look."),
    );
    expect(toast).toHaveBeenCalledTimes(1);
    await vi.waitFor(() => expect(host.querySelector("dialog")).toBeNull());
  });

  test("a Collaborator is asked with member", async () => {
    const { gateway } = await import("../gateway");
    vi.mocked(gateway.offerAlbum).mockReset();
    vi.mocked(gateway.offerAlbum).mockResolvedValue([null, { ok: true }]);
    const host = mount("creator", { i1: "Kari" });
    friendsListButton(host).click();
    await vi.waitFor(() => expect(box(host, "Kari")).toBeTruthy());
    box(host, "Kari").click();
    await vi.waitFor(() =>
      expect(button(host, "Add Kari, can add photos and videos")).toBeTruthy(),
    );
    expect(host.querySelector("dialog")!.getAttribute("aria-label")).toBe(
      "Invite from friends list",
    );
    expect(gateway.offerAlbum).not.toHaveBeenCalled();
    button(host, "Add Kari, can add photos and videos")!.click();
    await vi.waitFor(() => expect(gateway.offerAlbum).toHaveBeenCalledWith("f1", "i1", "member"));
    await vi.waitFor(() =>
      expect(toast).toHaveBeenCalledWith("Invited Kari. They can add photos and videos."),
    );
  });

  test("a partial result shows one line per friend and one Close, no toast", async () => {
    const { gateway } = await import("../gateway");
    vi.mocked(gateway.offerAlbum).mockReset();
    vi.mocked(gateway.offerAlbum).mockImplementation(async (_f, identity) =>
      identity === "i1" ? [null, { ok: true }] : [null, { ok: true, waiting: true }],
    );
    vi.mocked(toast).mockClear();
    const host = mount("creator", { i1: "Kari", i2: "ole" });
    friendsListButton(host).click();
    await vi.waitFor(() => expect(box(host, "Kari")).toBeTruthy());
    box(host, "Kari").click();
    box(host, "ole").click();
    await vi.waitFor(() => expect(button(host, "Add Kari and ole, can only look")).toBeTruthy());
    button(host, "Add Kari and ole, can only look")!.click();
    const dialog = () => host.querySelector<HTMLElement>("dialog")!;
    await vi.waitFor(() =>
      expect([...dialog().querySelectorAll("li")].map((l) => l.textContent!.trim())).toEqual([
        "Invited Kari.",
        "ole gets the invite when you both have Justus open. It waits up to 7 days.",
      ]),
    );
    expect([...dialog().querySelectorAll("button")].map((b) => b.textContent!.trim())).toEqual([
      "Close",
    ]);
    expect(toast).not.toHaveBeenCalled();
    button(dialog(), "Close")!.click();
    await expectBackAtInviteSheet(host);
  });

  test("Escape while inviting keeps the sheet", async () => {
    const host = mount("creator", { i1: "Kari", i2: "ole" });
    friendsListButton(host).click();
    await vi.waitFor(() => expect(box(host, "Kari")).toBeTruthy());
    box(host, "Kari").click();
    await vi.waitFor(() => expect(button(host, "Add Kari, can only look")).toBeTruthy());
    button(host, "Add Kari, can only look")!.click();
    await vi.waitFor(() => expect(host.textContent).toContain("Inviting Kari"));
    host.querySelector("dialog")!.dispatchEvent(new Event("cancel", { cancelable: true }));
    await Promise.resolve();
    expect(host.querySelector("dialog")).not.toBeNull();
    expect(host.textContent).toContain("Inviting Kari");
  });

  test("backdrop click is ignored while inviting", async () => {
    const { gateway } = await import("../gateway");
    vi.mocked(gateway.offerAlbum).mockReset();
    vi.mocked(gateway.offerAlbum).mockReturnValue(new Promise(() => {}));
    const host = mount("creator", { i1: "Kari", i2: "ole" });
    const opener = friendsListButton(host);
    opener.focus();
    opener.click();
    await vi.waitFor(() => expect(box(host, "Kari")).toBeTruthy());
    box(host, "Kari").click();
    box(host, "ole").click();
    await vi.waitFor(() => expect(button(host, "Add Kari and ole, can only look")).toBeTruthy());
    button(host, "Add Kari and ole, can only look")!.click();
    await vi.waitFor(() => expect(host.textContent).toContain("Inviting Kari and ole"));
    await vi.waitFor(() =>
      expect(host.querySelector("dialog")!.contains(document.activeElement)).toBe(true),
    );
    tapOutside(host.querySelector("dialog")!);
    await Promise.resolve();
    expect(host.querySelector("dialog")).not.toBeNull();
    expect(document.activeElement).not.toBe(opener);
    expect(host.textContent).toContain("If someone doesn't have Justus open, their invite waits.");
  });
});
