// @vitest-environment happy-dom
import { beforeAll, expect, it } from "vite-plus/test";
import { keepFieldInView } from "./field-in-view";

/** Gives a new element focus, and tells how focus was asked for from then on: at its two events, and in the next frame. */
async function askedAfterFocus(name: "input" | "button"): Promise<unknown[][]> {
  const control = document.body.appendChild(document.createElement(name));
  const { focus } = control;
  const asked: unknown[] = [];
  control.focus = (options) => asked.push(options);
  focus.call(control);
  const atOnce = asked.splice(0);
  await new Promise(requestAnimationFrame);
  return [atOnce, asked];
}

beforeAll(keepFieldInView);

const HELD = { preventScroll: true };

it("lets nothing scroll by itself for a field that gets focus, and leaves other controls alone", async () => {
  expect(await askedAfterFocus("input")).toEqual([
    [HELD, HELD],
    [HELD, HELD],
  ]);
  expect(await askedAfterFocus("button")).toEqual([[], []]);
});

it("does the same when the app comes back, which sends the field a focus event only", () => {
  const field = document.body.appendChild(document.createElement("input"));
  const asked: unknown[] = [];
  field.focus = (options) => asked.push(options);
  field.dispatchEvent(new FocusEvent("focus"));
  expect(asked).toEqual([HELD]);
});
