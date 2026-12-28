// @vitest-environment happy-dom
import { afterEach, beforeEach, expect, test, vi } from "vite-plus/test";
import { render } from "lit-html";
import { watch } from "@mantaq/lit";
import type { FolderSummary } from "@justus/core";
import { copy } from "../copy/copy";
import { people, peopleActor } from "../machines/people-machine";
import { inviteLinkFor } from "./invite";
import { inviteSheet } from "./invite-sheet";
import { inviteLink, inviteLinkActor } from "../machines/sharing/invite-link";

const toast = vi.hoisted(() => vi.fn());
vi.mock("./toast", () => ({ toast }));
vi.mock("../gateway", () => ({
  gateway: {
    friends: { list: async () => [null, { friends: [] }] },
    folders: async () => [null, { folders: [] }],
    status: async () => [null, {}],
    saveInviteLink: async () => [null, { ok: true }],
    endInviteLink: async () => [null, { ok: true }],
  },
}));

const HOUR = 3_600_000;
const SECOND = 1000;
const now = Math.floor(Date.now() / SECOND) * SECOND;
const newest = now + 24 * HOUR;
const older = now + HOUR;

interface AlbumOptions {
  id?: string;
}

function album(ends: number[], options: AlbumOptions = {}) {
  const links = ends.map((endsAt) => ({ madeAt: now, endsAt }));
  return {
    id: options.id ?? "f1",
    name: "Lisbon trip",
    role: "creator",
    invite: { code: "c", owner: "o", links },
  } as unknown as FolderSummary;
}

const writeText = vi.fn<(text: string) => Promise<void>>();
const host = document.createElement("div");

function show(folder: FolderSummary) {
  render(
    watch(peopleActor, ({ context }) =>
      inviteSheet(folder, {
        part: context.invitePart,
        myName: "Nils",
        uncopiedEndsAt: context.uncopiedEndsAt,
        memberIdentities: [],
        friends: {},
        requests: [],
        isAlone: true,
      }),
    ),
    host,
  );
}

function tap(label: string) {
  const buttons = [...host.querySelectorAll("button")];
  buttons.findLast((button) => button.textContent?.trim() === label)?.click();
}

const shownText = () => host.querySelector("[data-uncopied-link]")?.textContent ?? "";

beforeEach(() => {
  writeText.mockReset().mockRejectedValue(new Error("refused"));
  vi.stubGlobal("ClipboardItem", undefined);
  Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });
  document.body.append(host);
  people.open();
  people.openInvite();
});

afterEach(() => {
  render(null, host);
  people.close();
  toast.mockReset();
  vi.unstubAllGlobals();
});

test("a refused copy shows the link as text under the button instead of a toast", async () => {
  const folder = album([newest]);
  show(folder);
  expect(shownText()).toBe("");
  tap(copy("invite.copy_invite_link"));
  await vi.waitFor(() => expect(shownText()).toContain(inviteLinkFor(folder, "Nils", newest)));
  expect(shownText()).toContain(copy("logs.couldn_t_copy_select_and"));
  expect(toast).not.toHaveBeenCalled();
});

test("a link made by the refused tap shows before the album lists it", async () => {
  // Its own album: the link made here stays in the shared actor, and may end after `newest`.
  show(album([], { id: "f2" }));
  tap(copy("invite.copy_invite_link"));
  await vi.waitFor(() => expect(shownText()).toContain("https://"));
});

test("the text goes once a copy works", async () => {
  show(album([newest]));
  tap(copy("invite.copy_invite_link"));
  await vi.waitFor(() => expect(shownText()).not.toBe(""));
  writeText.mockResolvedValue();
  tap(copy("invite.copy_invite_link"));
  await vi.waitFor(() => expect(toast).toHaveBeenCalledWith(copy("invite.invite_link_copied")));
  expect(shownText()).toBe("");
});

test("the text goes once its link is turned off", async () => {
  show(album([newest, older]));
  tap(copy("invite.copy_invite_link"));
  await vi.waitFor(() => expect(shownText()).not.toBe(""));
  inviteLink.endLink("f1", { endsAt: newest });
  await inviteLinkActor.settled();
  show(album([older]));
  expect(shownText()).toBe("");
});

test("a copy refused after the sheet closed says so in a toast", async () => {
  show(album([newest]));
  let refuse: (error: Error) => void = () => {};
  writeText.mockReturnValue(
    new Promise((_resolve, reject) => {
      refuse = reject;
    }),
  );
  tap(copy("invite.copy_invite_link"));
  await vi.waitFor(() => expect(writeText).toHaveBeenCalled());
  people.closeInvite();
  refuse(new Error("refused"));
  await vi.waitFor(() =>
    expect(toast).toHaveBeenCalledWith(copy("invite.couldn_t_copy_the_invite_2")),
  );
});
