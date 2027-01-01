// @vitest-environment happy-dom
import { afterEach, describe, expect, test } from "vite-plus/test";
import {
  arePhotosMoving,
  MOST_MOVERS,
  movePhotos,
  PICTURES_WAIT_MS,
  sameSpot,
} from "./move-photos";

interface Run {
  draw: () => void | Promise<void>;
  finish: (error?: Error) => void;
}

interface BoxOptions {
  height?: number;
}

interface UnloadedPictureOptions {
  decode: () => Promise<void>;
}

/** A box on screen, its top edge at `top`; 100 tall unless sized. */
function box(top: number, options: BoxOptions = {}): DOMRect {
  return new DOMRect(0, top, 300, options.height ?? 100);
}

/** An element whose box is `rect`; happy-dom lays nothing out. */
function placed<T extends HTMLElement>(element: T, rect: DOMRect): T {
  element.getBoundingClientRect = () => rect;
  return element;
}

function reduceMotion(isReduced: boolean) {
  Object.defineProperty(window, "matchMedia", {
    configurable: true,
    value: () => ({ matches: isReduced }),
  });
}

/** Transitions the test settles by hand; `draw` is when the new page is drawn. */
function manualTransitions() {
  const runs: Run[] = [];
  const starts: string[] = [];
  function start(draw: () => void | Promise<void>) {
    starts.push("started");
    let resolve: () => void = () => {};
    let reject: (error: Error) => void = () => {};
    const finished = new Promise<void>((fulfil, refuse) => {
      resolve = fulfil;
      reject = refuse;
    });
    runs.push({ draw, finish: (error) => (error ? reject(error) : resolve()) });
    return { ready: Promise.resolve(), finished, skipTransition: () => {} };
  }
  reduceMotion(false);
  Object.defineProperty(document, "startViewTransition", { configurable: true, value: start });
  return { starts, runs };
}

function settle(): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, 0);
  });
}

/** The names on the elements under `root`, by `data-motion-key`; "" where none is set. */
function namesIn(root: HTMLElement): Record<string, string> {
  const names: Record<string, string> = {};
  for (const element of root.querySelectorAll<HTMLElement>("[data-motion-key]")) {
    names[element.dataset.motionKey ?? ""] = element.style.getPropertyValue("view-transition-name");
  }
  return names;
}

/** A grid: a heading and photo `a` in reach of the range 0 to 500, photo `far` out of it. */
function fixture() {
  const root = document.createElement("section");
  const heading = placed(document.createElement("h2"), box(0, { height: 40 }));
  heading.dataset.motionKey = "group:May";
  const photoA = placed(document.createElement("figure"), box(100));
  photoA.dataset.motionKey = "a";
  photoA.dataset.photoTile = "a";
  photoA.dataset.day = "2026-05-01";
  const far = placed(document.createElement("figure"), box(2500));
  far.dataset.motionKey = "far";
  far.dataset.photoTile = "far";
  root.append(heading, photoA, far);
  document.body.append(root);
  return { root, heading, photoA, far };
}

/** Photo `a` drawn again at a new place: the old one is gone and a new element has its key. */
function redrawPhotoA(root: HTMLElement, oldPhotoA: HTMLElement): HTMLElement {
  oldPhotoA.remove();
  const newPhotoA = placed(document.createElement("figure"), box(120));
  newPhotoA.dataset.motionKey = "a";
  root.append(newPhotoA);
  return newPhotoA;
}

const range = { top: 0, bottom: 500 };

afterEach(() => {
  document.body.innerHTML = "";
  Reflect.deleteProperty(document, "startViewTransition");
});

describe("arePhotosMoving", () => {
  test("false before any move", () => {
    expect(arePhotosMoving()).toBe(false);
  });
});

describe("sameSpot", () => {
  test("the held square, when it is still in root", () => {
    const { root, photoA } = fixture();
    expect(sameSpot({ root, held: photoA })).toBe(photoA);
  });

  test("else the element with the same data-photo-tile", () => {
    const { root, photoA } = fixture();
    const replacement = document.createElement("figure");
    replacement.dataset.photoTile = "a";
    root.append(replacement);
    photoA.remove();
    expect(sameSpot({ root, held: photoA })).toBe(replacement);
  });

  test("else the first element with the same data-day, in page order", () => {
    const { root, photoA } = fixture();
    const first = document.createElement("button");
    first.dataset.day = "2026-05-01";
    const second = document.createElement("button");
    second.dataset.day = "2026-05-01";
    root.append(first, second);
    photoA.remove();
    const held = document.createElement("button");
    held.dataset.day = "2026-05-01";
    expect(sameSpot({ root, held })).toBe(first);
  });

  test("else undefined", () => {
    const { root } = fixture();
    const gone = document.createElement("figure");
    gone.dataset.photoTile = "gone";
    expect(sameSpot({ root, held: gone })).toBeUndefined();
  });

  test("keys with quotes and brackets are compared, not selected", () => {
    const { root } = fixture();
    const odd = document.createElement("figure");
    odd.dataset.photoTile = `x"]y[`;
    const twin = document.createElement("figure");
    twin.dataset.photoTile = `x"]y[`;
    root.append(twin);
    expect(sameSpot({ root, held: odd })).toBe(twin);
  });
});

describe("movePhotos without view transitions", () => {
  test("applies at once, names nothing, and is not moving", () => {
    const { root } = fixture();
    reduceMotion(false);
    let applied = 0;
    movePhotos({ root, range, apply: () => (applied += 1) });
    expect({ applied, moving: arePhotosMoving(), names: namesIn(root) }).toEqual({
      applied: 1,
      moving: false,
      names: { "group:May": "", a: "", far: "" },
    });
  });
});

describe("movePhotos with view transitions", () => {
  test("names the elements in reach of the range, counting from 0 in page order", async () => {
    const { root } = fixture();
    const { starts, runs } = manualTransitions();
    movePhotos({ root, range, apply: () => {} });
    const moving = arePhotosMoving();
    expect({ started: starts.length, moving, names: namesIn(root) }).toEqual({
      started: 1,
      moving: true,
      names: { "group:May": "grid-0", a: "grid-1", far: "" },
    });
    runs[0].finish();
    await settle();
  });

  test("an element that stayed keeps its name; the new one for a key that left takes the old name", async () => {
    const { root, photoA } = fixture();
    const { runs } = manualTransitions();
    movePhotos({
      root,
      range,
      apply: () => {
        redrawPhotoA(root, photoA);
      },
    });
    await runs[0].draw();
    const newPhotoA = root.querySelector<HTMLElement>("[data-motion-key='a']");
    expect({
      names: namesIn(root),
      newPhotoAName: newPhotoA?.style.getPropertyValue("view-transition-name"),
    }).toEqual({
      names: { "group:May": "grid-0", a: "grid-1", far: "" },
      newPhotoAName: "grid-1",
    });
    runs[0].finish();
    await settle();
  });

  test("at the end the names are off every element, old and new, and the listeners are gone", async () => {
    const { root, photoA } = fixture();
    const { runs } = manualTransitions();
    movePhotos({
      root,
      range,
      apply: () => {
        redrawPhotoA(root, photoA);
      },
    });
    await runs[0].draw();
    runs[0].finish();
    await settle();
    expect({
      named: document.querySelectorAll("[style*='view-transition-name']").length,
      moving: arePhotosMoving(),
    }).toEqual({ named: 0, moving: false });
  });

  test("a rejected transition ends the move as well", async () => {
    const { root } = fixture();
    const { runs } = manualTransitions();
    movePhotos({ root, range, apply: () => {} });
    runs[0].finish(new Error("skipped"));
    await settle();
    expect({ moving: arePhotosMoving(), names: namesIn(root) }).toEqual({
      moving: false,
      names: { "group:May": "", a: "", far: "" },
    });
  });

  test("while it moves, a ctrl+wheel and gesture zoom are stopped; after, they are not", async () => {
    const { root } = fixture();
    const { runs } = manualTransitions();
    movePhotos({ root, range, apply: () => {} });
    const wheel = new WheelEvent("wheel", { cancelable: true });
    Object.defineProperty(wheel, "ctrlKey", { value: true });
    window.dispatchEvent(wheel);
    const gesture = new Event("gesturestart", { cancelable: true });
    window.dispatchEvent(gesture);
    expect({ wheel: wheel.defaultPrevented, gesture: gesture.defaultPrevented }).toEqual({
      wheel: true,
      gesture: true,
    });
    runs[0].finish();
    await settle();
    const later = new Event("gesturechange", { cancelable: true });
    window.dispatchEvent(later);
    expect(later.defaultPrevented).toBe(false);
  });
});

describe("movePhotos waits for pictures", () => {
  /** A picture on screen that has not loaded; its `decode` is `options.decode`. */
  function unloadedPicture(root: HTMLElement, options: UnloadedPictureOptions): HTMLImageElement {
    const picture = placed(document.createElement("img"), box(200));
    Object.defineProperty(picture, "complete", { value: false });
    picture.decode = options.decode;
    root.append(picture);
    return picture;
  }

  test("none to wait for -> the callback returns undefined", () => {
    const { root } = fixture();
    const { runs } = manualTransitions();
    movePhotos({ root, range, apply: () => {} });
    expect(runs[0].draw()).toBeUndefined();
    runs[0].finish();
  });

  test("a picture not loaded yet is set to eager, and the callback waits for its decode", async () => {
    const { root } = fixture();
    const { runs } = manualTransitions();
    let decoded: () => void = () => {};
    const picture = unloadedPicture(root, {
      decode: () =>
        new Promise<void>((resolve) => {
          decoded = resolve;
        }),
    });
    movePhotos({ root, range, apply: () => {} });
    const drawn = runs[0].draw();
    let done = false;
    void Promise.resolve(drawn).then(() => {
      done = true;
    });
    await settle();
    const before = { loading: picture.getAttribute("loading"), done };
    decoded();
    await drawn;
    expect({ before, after: done }).toEqual({
      before: { loading: "eager", done: false },
      after: true,
    });
    runs[0].finish();
    await settle();
  });

  test("a picture that never decodes is not waited for past PICTURES_WAIT_MS", async () => {
    const { root } = fixture();
    const { runs } = manualTransitions();
    unloadedPicture(root, { decode: () => new Promise<void>(() => {}) });
    movePhotos({ root, range, apply: () => {} });
    const started = Date.now();
    await runs[0].draw();
    const waited = Date.now() - started;
    expect(waited < PICTURES_WAIT_MS + 150).toBe(true);
    runs[0].finish();
    await settle();
  });

  test("a picture that fails is not waited for", async () => {
    const { root } = fixture();
    const { runs } = manualTransitions();
    unloadedPicture(root, { decode: () => Promise.reject(new Error("broken")) });
    movePhotos({ root, range, apply: () => {} });
    await runs[0].draw();
    runs[0].finish();
    await settle();
    expect(arePhotosMoving()).toBe(false);
  });
});

test("of too many photos, those nearest the middle of the screen move", async () => {
  const { runs } = manualTransitions();
  const root = document.createElement("section");
  const middle = window.innerHeight / 2;
  for (let gap = 0; gap < MOST_MOVERS + 2; gap += 1) {
    const photo = placed(document.createElement("figure"), box(middle + gap));
    photo.dataset.motionKey = `gap-${gap}`;
    root.append(photo);
  }
  document.body.append(root);
  movePhotos({ root, range: { top: 0, bottom: 5000 }, apply: () => {} });
  const still = Object.entries(namesIn(root)).filter(([, name]) => name === "");
  expect(still.map(([key]) => key)).toEqual([`gap-${MOST_MOVERS}`, `gap-${MOST_MOVERS + 1}`]);
  runs[0]?.finish();
  await settle();
});
