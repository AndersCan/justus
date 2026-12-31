// @vitest-environment happy-dom
import { render } from "lit-html";
import { expect, test } from "vite-plus/test";
import type { Point } from "./field-layout";
import { BREAK_AT, brokenLine, type BrokenLineOptions } from "./broken-line";

const phone: Point = { x: 0, y: 0 };
const peerEnd: Point = { x: 100, y: 0 };

function renderLine(from: Point, options: BrokenLineOptions): HTMLDivElement {
  const host = document.createElement("div");
  render(brokenLine(from, options), host);
  return host;
}

interface CoordsOfOptions {
  host: HTMLElement;
  selector: string;
}

/** The x1, y1, x2, y2 of the first element matching the selector. */
function coordsOf(options: CoordsOfOptions): number[] {
  const found = options.host.querySelector(options.selector);
  if (found === null) throw new Error(`no element for ${options.selector}`);
  return ["x1", "y1", "x2", "y2"].map((name) => Number(found.getAttribute(name)));
}

test("the reached part runs from this phone to 8 units before the break", () => {
  const host = renderLine(phone, { to: peerEnd, side: "between" });
  expect(coordsOf({ host, selector: ".peer-line-reached" })).toEqual([0, 0, 42, 0]);
});

test("the missed part runs from 8 units after the break to the peer", () => {
  const host = renderLine(phone, { to: peerEnd, side: "between" });
  expect(coordsOf({ host, selector: ".peer-line-missed" })).toEqual([58, 0, 100, 0]);
});

test("the cross at the break is an X of two lines, 5 units out in each direction", () => {
  const host = renderLine(phone, { to: peerEnd, side: "between" });
  const cross = host.querySelector(".peer-line-cross");
  if (cross === null) throw new Error("no cross");
  const arms = [...cross.querySelectorAll("line")].map((arm) =>
    ["x1", "y1", "x2", "y2"].map((name) => Number(arm.getAttribute(name))),
  );
  expect(arms).toEqual([
    [45, -5, 55, 5],
    [55, -5, 45, 5],
  ]);
});

test("with no side one muted line runs the whole way, with no cross and no reached part", () => {
  const host = renderLine(phone, { to: peerEnd, side: undefined });
  expect(host.querySelectorAll("line")).toHaveLength(1);
  expect(coordsOf({ host, selector: ".peer-line-missed" })).toEqual([0, 0, 100, 0]);
  expect(host.querySelectorAll(".peer-line-reached, .peer-line-cross")).toHaveLength(0);
});

test("a side breaks the line at its part of the length in BREAK_AT", () => {
  expect(BREAK_AT).toEqual({ yours: 0.3, between: 0.5, theirs: 0.7 });
  const yours = renderLine(phone, { to: peerEnd, side: "yours" });
  expect(coordsOf({ host: yours, selector: ".peer-line-reached" })).toEqual([0, 0, 22, 0]);
  const theirs = renderLine(phone, { to: peerEnd, side: "theirs" });
  expect(coordsOf({ host: theirs, selector: ".peer-line-missed" })).toEqual([78, 0, 100, 0]);
});
