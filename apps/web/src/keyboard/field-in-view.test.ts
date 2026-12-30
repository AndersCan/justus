// @vitest-environment happy-dom
import { expect, it } from "vite-plus/test";
import { keepFieldInView } from "./field-in-view";

/** Focuses a new element, and tells how focus was asked for from then on. */
function askedAfterFocus(name: "input" | "button"): unknown[] {
  const control = document.body.appendChild(document.createElement(name));
  const { focus } = control;
  const asked: unknown[] = [];
  control.focus = (options) => asked.push(options);
  focus.call(control);
  return asked;
}

it("lets nothing scroll by itself for a field that gets focus, and leaves other controls alone", () => {
  keepFieldInView();
  expect(askedAfterFocus("input")).toEqual([{ preventScroll: true }]);
  expect(askedAfterFocus("button")).toEqual([]);
});
