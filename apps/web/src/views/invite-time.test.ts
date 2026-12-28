// @vitest-environment happy-dom
import { afterEach, beforeEach, expect, test, vi } from "vite-plus/test";
import { render } from "lit-html";
import { copy } from "../copy/copy";
import { newLinkTimePart } from "./invite-time";

const mock = vi.hoisted(() => ({
  chooseLinkTime: vi.fn(),
  showInvitePart: vi.fn(),
}));
vi.mock("../machines/sharing/invite-link", () => ({
  inviteLink: { chooseLinkTime: mock.chooseLinkTime },
}));
vi.mock("../machines/people-machine", () => ({
  people: { showInvitePart: mock.showInvitePart },
}));

let host: HTMLElement;

beforeEach(() => {
  mock.chooseLinkTime.mockReset();
  mock.showInvitePart.mockReset();
  host = document.createElement("div");
  document.body.append(host);
});

afterEach(() => {
  host.remove();
});

function cards() {
  return [...host.querySelectorAll('[role="radio"]')];
}

test("a named group with one card per time, only the chosen one checked", () => {
  render(newLinkTimePart({ folderId: "f1", validFor: "1d" }), host);
  const group = host.querySelector('[role="radiogroup"]');
  expect(group?.getAttribute("aria-label")).toBe(copy("invite.link_works_for"));
  const shown = cards().map((card) => [
    card.textContent?.trim(),
    card.getAttribute("aria-checked"),
  ]);
  expect(shown).toEqual([
    ["10 minutes", "false"],
    ["1 hour", "false"],
    ["1 day", "true"],
    ["7 days", "false"],
  ]);
});

test.each([
  ["another time", 3, "7d"],
  ["the time chosen already", 2, "1d"],
] as const)("a tap on %s chooses it and goes back to the link", (_name, index, time) => {
  render(newLinkTimePart({ folderId: "f1", validFor: "1d" }), host);
  const card = cards()[index];
  if (!(card instanceof HTMLElement)) throw new Error(`no card ${index}`);
  card.click();
  expect(mock.chooseLinkTime.mock.calls).toEqual([["f1", time]]);
  expect(mock.showInvitePart.mock.calls).toEqual([["link"]]);
});
