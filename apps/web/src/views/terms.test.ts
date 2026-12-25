// @vitest-environment happy-dom
import { render } from "lit-html";
import { beforeEach, expect, it } from "vite-plus/test";
import { prefs, prefsActor, prefsMachine } from "../machines/prefs-machine";
import { afterTerms, navAllowedByTerms, termsView } from "./terms";

beforeEach(() => {
  localStorage.clear();
});

it("shows the terms on a fresh phone, before anything is agreed", () => {
  const actor = prefsMachine.create();
  expect(actor.snapshot().context.termsAccepted).toBeUndefined();
  const box = document.createElement("div");
  render(termsView(), box);
  expect(box.querySelector("[data-terms]")).not.toBeNull();
  expect(box.querySelector("[data-agree-terms]")).not.toBeNull();
  expect(box.querySelector('a[href="https://anderscan.github.io/justus/terms/"]')).not.toBeNull();
});

it("does not show again once the phone has agreed", () => {
  localStorage.setItem("justus:terms-accepted", "1");
  const actor = prefsMachine.create();
  expect(actor.snapshot().context.termsAccepted).toBe(1);
});

it("Agree saves the choice, updates the prefs and lets waiting sheets show", () => {
  const sheets = document.createElement("div");
  render(
    afterTerms(() => "Ask to join"),
    sheets,
  );
  expect(sheets.textContent).toBe("");
  const box = document.createElement("div");
  render(termsView(), box);
  box.querySelector<HTMLElement>("[data-agree-terms]")!.click();
  expect(localStorage.getItem("justus:terms-accepted")).toBe("1");
  expect(prefsActor.snapshot().context.termsAccepted).toBe(1);
  expect(sheets.textContent).toBe("Ask to join");
  expect(prefs.acceptTerms()).toBe(true);
});

it("hides the app nav on the terms screen until the phone agrees", () => {
  expect(navAllowedByTerms({ termsAccepted: undefined, shows: true })).toBe(false);
  expect(navAllowedByTerms({ termsAccepted: 1, shows: true })).toBe(true);
  expect(navAllowedByTerms({ termsAccepted: 1, shows: false })).toBe(false);
});
