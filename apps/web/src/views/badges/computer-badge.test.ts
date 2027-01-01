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
