// @vitest-environment happy-dom
import { afterEach, describe, expect, it } from "vite-plus/test";
import { keepAboveKeyboard } from "./above-keyboard";

const SCREEN_PX = 800;

class FakeArea extends EventTarget {
  height = SCREEN_PX;
  offsetTop = 0;
  scale = 1;
}

function openSheet() {
  const dialog = document.body.appendChild(document.createElement("dialog"));
  const field = dialog.appendChild(document.createElement("input"));
  const area = new FakeArea();
  const stop = keepAboveKeyboard(dialog, { area, pageHeight: () => SCREEN_PX });
  function resize(change: Partial<FakeArea>) {
    Object.assign(area, change);
    area.dispatchEvent(new Event("resize"));
  }
  function moveTo(offsetTop: number) {
    area.offsetTop = offsetTop;
    area.dispatchEvent(new Event("scroll"));
  }
  function placed() {
    return { top: dialog.style.top, height: dialog.style.height };
  }
  function underKeyboard() {
    return dialog.style.getPropertyValue("--under-keyboard");
  }
  function isMarked() {
    return dialog.hasAttribute("data-above-keyboard");
  }
  return { field, isMarked, moveTo, placed, resize, stop, underKeyboard };
}

afterEach(() => {
  document.body.innerHTML = "";
});

describe("keepAboveKeyboard", () => {
  it("gives the sheet the space the keyboard leaves", () => {
    const { placed, resize } = openSheet();
    resize({ height: 450 });
    expect(placed()).toEqual({ top: "0px", height: "450px" });
  });

  it("follows the visible part when the phone moves it", () => {
    const { moveTo, placed, resize } = openSheet();
    resize({ height: 450 });
    moveTo(120);
    expect(placed()).toEqual({ top: "120px", height: "450px" });
  });

  it("tells how far the surface goes on behind the keyboard, until it closes", () => {
    const { moveTo, resize, underKeyboard } = openSheet();
    resize({ height: 450 });
    const whileOpen = underKeyboard();
    // The keyboard is as tall wherever the phone moves the visible part.
    moveTo(120);
    const whileMoved = underKeyboard();
    resize({ height: SCREEN_PX });
    expect({ whileOpen, whileMoved, afterClose: underKeyboard() }).toEqual({
      whileOpen: "350px",
      whileMoved: "350px",
      afterClose: "",
    });
  });

  it("marks the sheet for as long as the keyboard is open", () => {
    const { isMarked, moveTo, resize } = openSheet();
    const before = isMarked();
    resize({ height: 450 });
    moveTo(350);
    const whileOpen = isMarked();
    resize({ height: SCREEN_PX });
    expect({ before, whileOpen, afterClose: isMarked() }).toEqual({
      before: false,
      whileOpen: true,
      afterClose: false,
    });
  });

  it("puts the sheet back when the keyboard closes, also when the visible part stays moved", () => {
    const { placed, resize } = openSheet();
    resize({ height: 450, offsetTop: 120 });
    resize({ height: SCREEN_PX, offsetTop: 24 });
    expect(placed()).toEqual({ top: "", height: "" });
  });

  it("leaves the sheet alone when a browser bar takes a little height", () => {
    const { placed, resize } = openSheet();
    resize({ height: SCREEN_PX - 93 });
    expect(placed()).toEqual({ top: "", height: "" });
  });

  it("leaves the sheet alone in a pinch zoom", () => {
    const { placed, resize } = openSheet();
    resize({ height: 400, scale: 2 });
    expect(placed()).toEqual({ top: "", height: "" });
  });

  it("stands above the keyboard on a zoomed page", () => {
    const { placed, resize } = openSheet();
    resize({ height: 225, offsetTop: 60, scale: 2 });
    expect(placed()).toEqual({ top: "60px", height: "225px" });
  });

  it("scrolls the field in use into sight when the keyboard opens, not when it closes", () => {
    const { field, resize } = openSheet();
    const asked: unknown[] = [];
    field.scrollIntoView = (how) => asked.push(how);
    field.focus();
    resize({ height: 450 });
    resize({ height: SCREEN_PX });
    expect(asked).toEqual([{ block: "nearest" }]);
  });

  it("stops when the sheet closes", () => {
    const { moveTo, placed, resize, stop } = openSheet();
    stop();
    resize({ height: 450 });
    moveTo(120);
    expect(placed()).toEqual({ top: "", height: "" });
  });

  it("does nothing in a browser that does not tell what is visible", () => {
    const dialog = document.createElement("dialog");
    const stop = keepAboveKeyboard(dialog, { area: undefined, pageHeight: () => SCREEN_PX });
    stop();
    expect({ top: dialog.style.top, height: dialog.style.height }).toEqual({ top: "", height: "" });
  });
});
