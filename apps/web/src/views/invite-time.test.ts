// @vitest-environment happy-dom
import { afterEach, beforeEach, expect, test, vi } from "vite-plus/test";
import { render } from "lit-html";
import type { ValidFor } from "../machines/sharing/invite-link-machine";
import { VALID_FOR_LABEL } from "../machines/sharing/invite-link-machine";
import { copy } from "../copy/copy";
import { newLinkTimePart } from "./invite-time";

const mock = vi.hoisted(() => ({
  chooseLinkTime: vi.fn(),
}));
vi.mock("../machines/sharing/invite-link", () => ({
  inviteLink: { chooseLinkTime: mock.chooseLinkTime },
}));

let host: HTMLElement;

beforeEach(() => {
  mock.chooseLinkTime.mockReset();
  host = document.createElement("div");
  document.body.append(host);
});

afterEach(() => {
  host.remove();
});

function radios() {
  return [...host.querySelectorAll<HTMLInputElement>('input[type="radio"]')];
}

test("new link: a fieldset named by an sr-only legend, one radio per time", () => {
  render(newLinkTimePart({ folderId: "f1", validFor: "1h" }), host);
  const fieldset = host.querySelector("fieldset");
  expect(fieldset?.querySelector("legend")?.textContent?.trim()).toBe(
    copy("invite.link_works_for"),
  );
  expect(fieldset?.querySelector("legend")?.classList.contains("sr-only")).toBe(true);
  const items = radios();
  expect(items.map((radio) => radio.value)).toEqual(["10m", "1h", "1d", "7d"]);
  expect(items.every((radio) => radio.name === "link-valid-for")).toBe(true);
  expect(
    items.every(
      (radio) =>
        radio.classList.contains("h-5") &&
        radio.classList.contains("w-5") &&
        radio.classList.contains("accent-accent"),
    ),
  ).toBe(true);
});

test("new link: each label shows its time and is at least 44px high", () => {
  render(newLinkTimePart({ folderId: "f1", validFor: "1h" }), host);
  const labels = [...host.querySelectorAll("label")];
  expect(labels.map((label) => label.textContent?.trim())).toEqual(
    (["10m", "1h", "1d", "7d"] as ValidFor[]).map((time) => VALID_FOR_LABEL[time]),
  );
  expect(labels.every((label) => label.classList.contains("min-h-11"))).toBe(true);
});

test("new link: only the radio of validFor is checked", () => {
  render(newLinkTimePart({ folderId: "f1", validFor: "1d" }), host);
  expect(radios().map((radio) => radio.checked)).toEqual([false, false, true, false]);
});

test("new link: picking a radio chooses that time", () => {
  render(newLinkTimePart({ folderId: "f1", validFor: "1h" }), host);
  const seven = radios().find((radio) => radio.value === "7d");
  if (!seven) throw new Error("no 7d radio");
  seven.checked = true;
  seven.dispatchEvent(new Event("change"));
  expect(mock.chooseLinkTime).toHaveBeenCalledWith("f1", "7d");
});
