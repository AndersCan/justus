// @vitest-environment happy-dom
import { expect, test } from "vite-plus/test";
import { prefs, prefsActor } from "../machines/prefs-machine";
import { openMonth } from "./open-month";

/** A page with the photos, one button, and the heading the months calendar has for July. */
function openMonthPage(attribute: string) {
  const root = document.createElement("div");
  root.setAttribute(attribute, "");
  const pressed = document.createElement("button");
  const heading = document.createElement("h2");
  heading.dataset.photoGroup = "July 2026";
  heading.tabIndex = -1;
  root.append(pressed, heading);
  document.body.replaceChildren(root);
  return { pressed, heading };
}

test("openMonth shows the months and focuses the one pressed", () => {
  prefs.setZoom("year");
  const { pressed, heading } = openMonthPage("data-album-photos");
  openMonth("July 2026", pressed);
  expect(prefsActor.snapshot().context.calendar).toBe("month");
  expect(document.activeElement).toBe(heading);
});

test("openMonth does nothing outside the photos", () => {
  prefs.setZoom("year");
  const { pressed } = openMonthPage("data-other");
  openMonth("July 2026", pressed);
  expect(prefsActor.snapshot().context.calendar).toBe("year");
});
