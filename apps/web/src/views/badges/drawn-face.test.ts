// @vitest-environment happy-dom
import { render, svg } from "lit-html";
import { expect, test } from "vite-plus/test";
import { drawnFace, type DrawnFaceOptions } from "./drawn-face";
import { GLYPH_BOX, SCREEN_RECT, STAND_PATH } from "./computer-badge";

const FACE: DrawnFaceOptions = {
  x: 100,
  y: 50,
  radius: 17,
  state: "connected",
  isComputer: false,
  isPhone: false,
  initials: "AL",
};

function drawingOf(options: DrawnFaceOptions): SVGSVGElement {
  const host = document.createElement("div");
  render(svg`<svg>${drawnFace(options)}</svg>`, host);
  const drawing = host.querySelector<SVGSVGElement>("svg");
  if (drawing === null) throw new Error("no svg");
  return drawing;
}

test("a person is a circle with the state's classes and the initials", () => {
  const drawing = drawingOf(FACE);
  const circle = drawing.querySelector("circle");
  expect({
    classes: circle?.getAttribute("class"),
    cx: circle?.getAttribute("cx"),
    r: circle?.getAttribute("r"),
    initials: drawing.querySelector("text.peer-initials")?.textContent,
    computerFaces: drawing.querySelectorAll("[data-computer-face]").length,
  }).toEqual({
    classes: "peer-face peer-face-connected",
    cx: "100",
    r: "17",
    initials: "AL",
    computerFaces: 0,
  });
});

test("a computer is a rounded square as wide as the circle is across, with no initials", () => {
  const drawing = drawingOf({ ...FACE, isComputer: true, state: "stuck" });
  const square = drawing.querySelector("[data-computer-face]");
  expect({
    tag: square?.tagName.toLowerCase(),
    classes: square?.getAttribute("class"),
    x: square?.getAttribute("x"),
    y: square?.getAttribute("y"),
    width: square?.getAttribute("width"),
    height: square?.getAttribute("height"),
    rx: square?.getAttribute("rx"),
    circles: drawing.querySelectorAll("circle").length,
    initials: drawing.querySelectorAll("text").length,
  }).toEqual({
    tag: "rect",
    classes: "peer-face peer-face-stuck",
    x: "83",
    y: "33",
    width: "34",
    height: "34",
    rx: "8",
    circles: 0,
    initials: 0,
  });
});

test("the screen glyph is centred on the face, in the shared glyph shapes", () => {
  const drawing = drawingOf({ ...FACE, isComputer: true });
  const glyph = drawing.querySelector("g[data-computer-glyph]");
  const scale = 18 / GLYPH_BOX;
  expect({
    transform: glyph?.getAttribute("transform"),
    screenWidth: glyph?.querySelector("rect")?.getAttribute("width"),
    screenHeight: glyph?.querySelector("rect")?.getAttribute("height"),
    stand: glyph?.querySelector("path")?.getAttribute("d"),
  }).toEqual({
    transform: `translate(91 41) scale(${scale})`,
    screenWidth: String(SCREEN_RECT.width),
    screenHeight: String(SCREEN_RECT.height),
    stand: STAND_PATH,
  });
});

test("the glyph has the class the stylesheet colours like the initials", () => {
  const drawing = drawingOf({ ...FACE, isComputer: true });
  expect(drawing.querySelector("g")?.getAttribute("class")).toBe("peer-computer-glyph");
});
