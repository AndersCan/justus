// @vitest-environment happy-dom
import { describe, expect, test, vi } from "vite-plus/test";
import { render } from "lit-html";
import type { FolderSummary } from "@justus/core";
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
  test("the Link works for picker has no hint under its label", () => {
    const host = document.createElement("div");
    render(
      invitePanel(folder, { myName: "Nils", admin: "Nils", qrShown: false }),
      host,
    );
    expect(host.querySelector('[data-copy-id="invite.link_works_for_hint"]')).toBeNull();
    expect(host.querySelector("select")).not.toBeNull();
  });
});
