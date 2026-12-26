// @vitest-environment happy-dom
import { render } from "lit-html";
import { afterEach, beforeEach, expect, test, vi } from "vite-plus/test";
import type { ComparedPhoto } from "../compare-photo/load-pair";

vi.mock("../gateway", () => ({ gateway: { media: {} } }));
const { comparePhoto, comparePhotoActor } = await import("../machines/compare-photo-machine");
const { comparePhotoView } = await import("./compare-photo");

const size = { width: 4032, height: 3024 };
const photo: ComparedPhoto = {
  original: { url: "data:original", bytes: 4_200_000, hasHdr: true, kind: "HEIC", size },
  small: {
    url: "data:copy",
    bytes: 800_000,
    hasHdr: false,
    kind: "JPEG",
    size: { width: 2560, height: 1920 },
  },
};

let host: HTMLElement;

beforeEach(() => {
  host = document.createElement("div");
  document.body.append(host);
  render(comparePhotoView(), host);
});

afterEach(() => {
  comparePhotoActor.send({ type: "PAGE_LEFT" });
  render(null, host);
  host.remove();
});

function compare(shown: ComparedPhoto = photo) {
  comparePhotoActor.send({ type: "PICK_STARTED" });
  comparePhotoActor.send({ type: "PHOTO_LOADED", payload: { photo: shown } });
}

function inView(): string[] {
  const pictures = [...host.querySelectorAll("[data-compare-stage] img:not([data-hidden])")];
  return pictures.map((picture) => picture.getAttribute("src") ?? "");
}

function touch(type: string, isPrimary = true) {
  const stage = host.querySelector("[data-compare-stage]");
  stage?.dispatchEvent(new PointerEvent(type, { bubbles: true, isPrimary, button: 0 }));
}

test.each(["pointerup", "pointercancel", "pointerleave"])(
  "holding shows the original until %s",
  (end) => {
    compare();
    const before = inView();
    touch("pointerdown");
    const held = inView();
    touch(end);
    expect([before, held, inView()]).toEqual([["data:copy"], ["data:original"], ["data:copy"]]);
  },
);

test("a second finger ends the hold, so a pinch zooms the version in view", () => {
  compare();
  touch("pointerdown");
  touch("pointerdown", false);
  expect(inView()).toEqual(["data:copy"]);
});

test("the switch keeps the original in view, and holding then shows the copy", () => {
  compare();
  host.querySelector<HTMLElement>("[role=radio]")?.click();
  const chosen = inView();
  touch("pointerdown");
  expect([chosen, inView()]).toEqual([["data:original"], ["data:copy"]]);
});

test("the table names what differs", () => {
  compare();
  const cells = [...host.querySelectorAll("[data-compare-facts] tbody td")];
  expect(cells.map((cell) => cell.textContent)).toEqual([
    ...["4032 × 3024", "2560 × 1920"],
    ...["4.2 MB", "0.8 MB"],
    ...["HEIC", "JPEG"],
    ...["Yes", "No"],
  ]);
});

test("an original this phone cannot show leaves the album copy, with nothing to switch to", () => {
  compare({ ...photo, original: { ...photo.original, size: undefined } });
  touch("pointerdown");
  expect(inView()).toEqual(["data:copy"]);
  expect(host.querySelector("[role=radio]")).toBeNull();
  expect(host.textContent).toContain("This phone can't show the original photo.");
  expect(host.querySelector("[data-compare-facts]")).not.toBeNull();
});

test("the button waits while a photo is read, and a failure is said", () => {
  comparePhotoActor.send({ type: "PICK_STARTED" });
  expect(host.querySelector("button")?.disabled).toBe(true);
  comparePhotoActor.send({ type: "LOAD_FAILED" });
  expect(host.querySelector("[role=alert]")?.textContent).toContain("Couldn't open the photo.");
});

test("a chosen file is picked", () => {
  const pick = vi.spyOn(comparePhoto, "pick").mockResolvedValue();
  const input = host.querySelector("input");
  const file = new File([], "a.jpg");
  Object.defineProperty(input, "files", { value: [file] });
  input?.dispatchEvent(new Event("change"));
  expect(pick.mock.calls).toEqual([[file]]);
});
