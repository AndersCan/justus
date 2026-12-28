// @vitest-environment happy-dom
import { afterEach, beforeEach, expect, test, vi } from "vite-plus/test";
import { render } from "lit-html";
import type { FolderSummary } from "@justus/core";
import { copy } from "../copy/copy";
import { friendsRow, type InviteSheetOptions } from "./invite-sheet";

const mock = vi.hoisted(() => ({
  openAddFriend: vi.fn(),
  confirm: vi.fn(),
  toast: vi.fn(),
}));
vi.mock("../gateway", () => ({
  gateway: {
    friends: { list: async () => [null, { friends: [] }] },
    turnOffInvite: vi.fn(),
    saveInviteLink: vi.fn(),
    endInviteLink: vi.fn(),
    folders: async () => [null, { folders: [] }],
    requests: async () => [null, { requests: [] }],
    status: async () => [null, {}],
  },
}));
vi.mock("./toast", () => ({ toast: mock.toast }));
vi.mock("./confirm", () => ({ confirmAction: mock.confirm }));
vi.mock("./add-friend-sheet", () => ({ openAddFriend: mock.openAddFriend }));

let host: HTMLElement;
let opener: HTMLElement;

beforeEach(() => {
  mock.openAddFriend.mockReset();
  host = document.createElement("div");
  document.body.append(host);
  opener = document.createElement("button");
  opener.setAttribute("data-invite-open", "");
  document.body.append(opener);
});

afterEach(() => {
  host.remove();
  opener.remove();
});

function folderWith(invitedIdentities: string[] = []): FolderSummary {
  return {
    id: "folder-1",
    name: "Trip",
    invitedFriends: invitedIdentities.map((identity) => ({ identity, name: identity })),
  } as unknown as FolderSummary;
}

function optionsWith(overrides: Partial<InviteSheetOptions> = {}): InviteSheetOptions {
  return {
    part: "link",
    myName: "Ann",
    memberIdentities: [],
    friends: {},
    requests: [],
    isAlone: false,
    ...overrides,
  };
}

function draw(folder: FolderSummary, options: InviteSheetOptions) {
  render(friendsRow(folder, options), host);
}

test("no saved friends: renders nothing", () => {
  draw(folderWith(), optionsWith({ friends: {} }));
  expect(host.querySelector("button")).toBeNull();
  expect(host.querySelector("p")).toBeNull();
  expect(host.textContent?.trim()).toBe("");
});

test("every saved friend already in the album: muted text, no button", () => {
  draw(folderWith(), optionsWith({ friends: { a: "Bo" }, memberIdentities: ["a"] }));
  expect(host.querySelector("button")).toBeNull();
  const note = host.querySelector("p");
  expect(note?.textContent?.trim()).toBe(copy("invite.all_friends_in_or_invited"));
  expect(note?.classList.contains("text-muted")).toBe(true);
});

test("every saved friend invited already: muted text, no button", () => {
  draw(folderWith(["a"]), optionsWith({ friends: { a: "Bo" } }));
  expect(host.querySelector("button")).toBeNull();
  expect(host.querySelector("p")?.textContent?.trim()).toBe(
    copy("invite.all_friends_in_or_invited"),
  );
});

test("a saved friend free to invite: text-like button, 44px high, left-aligned", () => {
  draw(folderWith(), optionsWith({ friends: { a: "Bo" } }));
  const button = host.querySelector("button");
  expect(button?.textContent?.trim()).toBe(copy("invite.add_a_friend"));
  expect(button?.classList.contains("ui-btn-ghost")).toBe(true);
  expect(button?.classList.contains("bg-transparent")).toBe(true);
  expect(button?.classList.contains("min-h-11")).toBe(true);
  expect(button?.classList.contains("text-left")).toBe(true);
});

test("tapping the button opens the friend picker with the taken identities", () => {
  draw(
    folderWith(["b"]),
    optionsWith({ friends: { a: "Bo", b: "Cy", c: "Di" }, memberIdentities: ["a"] }),
  );
  host.querySelector("button")?.click();
  expect(mock.openAddFriend).toHaveBeenCalledTimes(1);
  const [button, album, friends, taken] = mock.openAddFriend.mock.calls[0];
  expect(button).toBe(opener);
  expect(album).toEqual({ folderId: "folder-1", albumName: "Trip" });
  expect(friends).toEqual({ a: "Bo", b: "Cy", c: "Di" });
  expect(taken).toEqual(["a", "b"]);
});
