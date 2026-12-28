// @vitest-environment happy-dom
import { afterEach, beforeEach, expect, test, vi } from "vite-plus/test";
import { render } from "lit-html";
import type { ValidFor } from "../machines/sharing/invite-link-machine";
import { VALID_FOR_LABEL } from "../machines/sharing/invite-link-machine";
import { copy } from "../copy/copy";
import { linkEndText } from "../utils/time";
import { longerTimePart, newLinkTimePart } from "./invite-time";

const mock = vi.hoisted(() => ({
  chooseLinkTime: vi.fn(),
  longerTimes: vi.fn(),
}));
vi.mock("../machines/sharing/invite-link", () => ({
  inviteLink: { chooseLinkTime: mock.chooseLinkTime },
}));
vi.mock("../utils/invite-state", () => ({ longerTimes: mock.longerTimes }));

const MINUTE = 60_000;
let host: HTMLElement;

beforeEach(() => {
  mock.chooseLinkTime.mockReset();
  mock.longerTimes.mockReset();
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

test("longer: first a muted line with the end of the live link", () => {
  const now = Date.now();
  const endsAt = now + 30 * MINUTE;
  mock.longerTimes.mockReturnValue(["1h"]);
  render(longerTimePart({ endsAt, now, onPick: vi.fn() }), host);
  const first = host.querySelector("p");
  expect(first?.textContent?.trim()).toBe(
    copy("invite.now_valid_until", { end: linkEndText(endsAt, now) }),
  );
  expect(first?.classList.contains("text-muted")).toBe(true);
});

test("longer: one full-width button per longer time, in order, none a radio", () => {
  const now = Date.now();
  mock.longerTimes.mockReturnValue(["1h", "1d", "7d"]);
  render(longerTimePart({ endsAt: now, now, onPick: vi.fn() }), host);
  const buttons = [...host.querySelectorAll("button")];
  expect(buttons.map((button) => button.textContent?.trim())).toEqual(
    ["1h", "1d", "7d"].map((time) =>
      copy("invite.time_from_now", { time: VALID_FOR_LABEL[time as ValidFor] }),
    ),
  );
  expect(
    buttons.every(
      (button) =>
        button.classList.contains("ui-btn-ghost") &&
        button.classList.contains("w-full") &&
        button.classList.contains("min-h-11") &&
        button.classList.contains("text-left"),
    ),
  ).toBe(true);
  expect(host.querySelectorAll('input[type="radio"]').length).toBe(0);
});

test("longer: each button has an aria-hidden empty circle before its text", () => {
  const now = Date.now();
  mock.longerTimes.mockReturnValue(["10m"]);
  render(longerTimePart({ endsAt: now, now, onPick: vi.fn() }), host);
  const circle = host.querySelector("button > span");
  expect(circle?.getAttribute("aria-hidden")).toBe("true");
});

test("longer: tapping a button calls onPick with its time", () => {
  const now = Date.now();
  const onPick = vi.fn();
  mock.longerTimes.mockReturnValue(["1h", "1d"]);
  render(longerTimePart({ endsAt: now, now, onPick }), host);
  host.querySelectorAll("button")[1]?.click();
  expect(onPick).toHaveBeenCalledWith("1d");
});

test("longer: no longer time left -> no buttons, the longest-time line", () => {
  const now = Date.now();
  mock.longerTimes.mockReturnValue([]);
  render(longerTimePart({ endsAt: now, now, onPick: vi.fn() }), host);
  expect(host.querySelectorAll("button").length).toBe(0);
  expect(host.textContent).toContain(copy("invite.longest_time"));
});
