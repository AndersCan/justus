// @vitest-environment happy-dom
import { describe, expect, test, vi } from "vite-plus/test";
import { render } from "lit-html";
import type { FolderSummary } from "@justus/core";
import { copy } from "../copy/copy";
import { invitePanel } from "./invite";

vi.mock("../gateway", () => ({
  gateway: {
    friends: { list: async () => [null, { friends: [] }] },
    turnOffInvite: vi.fn(() => new Promise(() => {})),
    saveInviteLink: vi.fn(async () => [null, { ok: true }]),
    clearDeclinedFriend: vi.fn(async () => [null, { ok: true }]),
  },
}));

const folder = {
  id: "f1",
  name: "Lisbon trip",
  role: "creator",
  invite: { code: "c", owner: "o" },
} as unknown as FolderSummary;

describe("invite copy hints", () => {
  test("the Link works for picker has a muted hint under its label", () => {
    const host = document.createElement("div");
    render(
      invitePanel(folder, "Nils", "Nils", false, () => {}),
      host,
    );
    const hint = host.querySelector<HTMLElement>('[data-copy-id="invite.link_works_for_hint"]');
    expect(hint?.textContent?.trim()).toBe(copy("invite.link_works_for_hint"));
    expect(hint?.closest(".text-muted")).not.toBeNull();
  });

  test("the copied note leads with when the link stops working and says where to paste it", () => {
    expect(copy("invite.copied_works_until", { end: "Fri 11 Dec 1:21 AM" })).toBe(
      "Copied. Works until Fri 11 Dec 1:21 AM; you accept each person who asks. Paste it in a chat with the people you want in.",
    );
  });
});
