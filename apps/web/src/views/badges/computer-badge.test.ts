// @vitest-environment happy-dom
import { render } from "lit-html";
import { expect, test } from "vite-plus/test";
import { computerBadge, STAND_PATH } from "./computer-badge";

function badgeOf(options: Parameters<typeof computerBadge>[0]): HTMLElement {
  const host = document.createElement("div");
  render(computerBadge(options), host);
  const badge = host.querySelector<HTMLElement>("[data-computers-badge]");
  if (badge === null) throw new Error("no computer badge");
  return badge;
}

test("the default badge is the medium size, with the glyph at its size", () => {
  const badge = badgeOf({});
  expect({
    classes: badge.className.split(" ").filter((name) => name.startsWith("ui-avatar")),
    glyph: badge.querySelector("svg")?.getAttribute("class"),
  }).toEqual({ classes: ["ui-avatar-md", "ui-avatar-square-outline"], glyph: "size-5" });
});

test("the small badge has the small glyph and draws the stand of the computer", () => {
  const badge = badgeOf({ size: "ui-avatar-sm" });
  expect({
    hasSmall: badge.classList.contains("ui-avatar-sm"),
    glyph: badge.querySelector("svg")?.getAttribute("class"),
    stand: badge.querySelector("path")?.getAttribute("d"),
  }).toEqual({ hasSmall: true, glyph: "size-3.5", stand: STAND_PATH });
});

test("the badge has no letters, so it never reads as a person", () => {
  expect(badgeOf({}).textContent?.trim()).toBe("");
});

test("the screen glyph draws the screen rect and the round-capped stand", () => {
  const badge = badgeOf({});
  const rect = badge.querySelector("rect");
  expect({
    screen: [
      rect?.getAttribute("x"),
      rect?.getAttribute("y"),
      rect?.getAttribute("width"),
      rect?.getAttribute("height"),
      rect?.getAttribute("rx"),
    ],
    cap: badge.querySelector("path")?.getAttribute("stroke-linecap"),
  }).toEqual({ screen: ["1.5", "2.5", "13", "8.5", "1.5"], cap: "round" });
});

test("the phone glyph draws the phone rect with its test id and the round-capped foot line", () => {
  const badge = badgeOf({ isPhone: true });
  const rect = badge.querySelector("rect");
  expect({
    phone: [
      rect?.getAttribute("data-testid"),
      rect?.getAttribute("x"),
      rect?.getAttribute("y"),
      rect?.getAttribute("width"),
      rect?.getAttribute("height"),
      rect?.getAttribute("rx"),
    ],
    foot: badge.querySelector("path")?.getAttribute("d"),
    cap: badge.querySelector("path")?.getAttribute("stroke-linecap"),
  }).toEqual({
    phone: ["phone-glyph", "4", "1.5", "8", "13", "1.75"],
    foot: "M7 12.25h2",
    cap: "round",
  });
});

test("a phone badge draws the phone glyph, not the screen", () => {
  const badge = badgeOf({ isPhone: true });
  expect({
    phone: badge.querySelector("[data-testid='phone-glyph']") !== null,
    screen: badge.querySelector("rect:not([data-testid])") ?? undefined,
  }).toEqual({ phone: true, screen: undefined });
});

test("a computer badge draws the screen, not the phone glyph", () => {
  const badge = badgeOf({});
  expect({
    phone: badge.querySelector("[data-testid='phone-glyph']") ?? undefined,
    width: badge.querySelector("rect")?.getAttribute("width"),
  }).toEqual({ phone: undefined, width: "13" });
});
