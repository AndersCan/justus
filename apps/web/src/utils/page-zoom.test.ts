// @vitest-environment happy-dom
import { describe, it, expect, beforeEach, afterEach } from "vite-plus/test";
import { isPageZoomed, resetPageZoom, watchPageZoom } from "./page-zoom";

interface FakeViewport extends EventTarget {
  scale: number;
}
function fakeViewport(scale: number): FakeViewport {
  return Object.assign(new EventTarget(), { scale });
}

describe("isPageZoomed", () => {
  it("is false when there is no viewport", () => {
    expect(isPageZoomed(undefined)).toBe(false);
  });

  it("is false at the normal scale and within the 1.01 tolerance", () => {
    expect(isPageZoomed({ scale: 1 })).toBe(false);
    expect(isPageZoomed({ scale: 1.005 })).toBe(false);
  });

  it("is true once the page is zoomed past the tolerance", () => {
    expect(isPageZoomed({ scale: 1.5 })).toBe(true);
  });
});

describe("watchPageZoom", () => {
  it("toggles data-page-zoomed on the root as the viewport resizes", () => {
    const viewport = fakeViewport(1);
    const root = document.createElement("html");
    watchPageZoom(viewport, root);

    viewport.scale = 2;
    viewport.dispatchEvent(new Event("resize"));
    expect(root.hasAttribute("data-page-zoomed")).toBe(true);

    viewport.scale = 1;
    viewport.dispatchEvent(new Event("resize"));
    expect(root.hasAttribute("data-page-zoomed")).toBe(false);
  });

  it("does nothing without a viewport", () => {
    const root = document.createElement("html");
    expect(() => watchPageZoom(undefined, root)).not.toThrow();
    expect(root.hasAttribute("data-page-zoomed")).toBe(false);
  });
});

describe("resetPageZoom", () => {
  let meta: HTMLMetaElement;
  let frames: Array<() => void>;
  function flushFrame() {
    frames.splice(0).forEach((callback) => callback());
  }
  function nextFrame(callback: () => void) {
    frames.push(callback);
  }

  beforeEach(() => {
    meta = document.createElement("meta");
    meta.name = "viewport";
    meta.content = "width=device-width, initial-scale=1";
    document.head.append(meta);
    frames = [];
  });

  afterEach(() => {
    meta.remove();
  });

  it("does nothing when the page is not zoomed", () => {
    resetPageZoom({ scale: 1 }, { doc: document, nextFrame });
    expect(meta.content).toBe("width=device-width, initial-scale=1");
    expect(frames).toHaveLength(0);
  });

  it("limits the zoom, then restores the original content after two frames", () => {
    resetPageZoom({ scale: 2 }, { doc: document, nextFrame });
    expect(meta.content).toBe("width=device-width, initial-scale=1, maximum-scale=1");

    flushFrame();
    expect(meta.content).toBe("width=device-width, initial-scale=1, maximum-scale=1");

    flushFrame();
    expect(meta.content).toBe("width=device-width, initial-scale=1");
  });

  it("a second call before the restore keeps the original content", () => {
    resetPageZoom({ scale: 2 }, { doc: document, nextFrame });
    resetPageZoom({ scale: 2 }, { doc: document, nextFrame });
    flushFrame();
    flushFrame();
    expect(meta.content).toBe("width=device-width, initial-scale=1");
  });
});
