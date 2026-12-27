// @vitest-environment happy-dom
import { afterEach, beforeEach, expect, test, vi } from "vite-plus/test";
import { nothing, render } from "lit-html";
import type { Photo } from "@justus/core";

const hoisted = vi.hoisted(() => ({ toast: vi.fn() }));
vi.mock("../gateway", () => ({ gateway: {} }));
vi.mock("./toast", () => ({ toast: hoisted.toast }));

import { copy } from "../copy/copy";
import { sharePhotos } from "../machines/share-photos/share-photos";
import {
  isPicked,
  pickBar,
  pickMark,
  sayHowSharingEnded,
  tileTap,
  type SharingNow,
} from "./share-photos-bar";

const mine = { id: "lake", mine: true, folderId: "hytta", addedAt: 1 } as Photo;
const nils = { id: "nils", mine: false, folderId: "hytta", addedAt: 2 } as Photo;
const elsewhere = { id: "fire", mine: true, folderId: "family", addedAt: 3 } as Photo;

function sharing(over: Partial<SharingNow> = {}): SharingNow {
  return { step: "pickingPhotos", folderId: "hytta", ids: [], tried: 0, ...over };
}

function mounted(template: unknown): HTMLElement {
  const host = document.createElement("div");
  document.body.append(host);
  render(template as never, host);
  return host;
}

beforeEach(() => {
  Object.assign(window, { BareShell: true });
});

afterEach(() => {
  document.body.innerHTML = "";
  Reflect.deleteProperty(window, "BareShell");
  vi.restoreAllMocks();
  vi.clearAllMocks();
});

test("the bar is absent while not sharing", () => {
  const host = mounted(pickBar(sharing({ step: "notSharing" })));
  expect(host.querySelector("[data-share-bar]")).toBeNull();
});

test("the bar's height is kept for the toasts while it is shown, and gone with it", () => {
  const measured: (() => void)[] = [];
  class SizeWatch {
    constructor(measure: () => void) {
      measured.push(measure);
    }
    observe() {}
    disconnect() {}
  }
  vi.stubGlobal("ResizeObserver", SizeWatch);
  const room = () => document.documentElement.style.getPropertyValue("--share-bar");
  const host = mounted(pickBar(sharing()));
  const bar = host.querySelector("[data-share-bar]");
  if (bar) Object.defineProperty(bar, "offsetHeight", { value: 68 });
  measured.at(-1)?.();
  const whileShown = room();
  render(pickBar(sharing({ step: "notSharing" })), host);
  vi.unstubAllGlobals();
  expect({ whileShown, after: room() }).toEqual({ whileShown: "68px", after: "" });
});

test("picking shows the count in a status line, and Share is disabled at zero", () => {
  const host = mounted(pickBar(sharing({ ids: ["lake"] })));
  expect(host.querySelector('[role="status"]')?.textContent).toContain(
    copy("share_photos.picked", { count: 1 }),
  );
  const buttons = [...host.querySelectorAll("button")];
  expect(buttons.map((b) => b.textContent?.trim())).toEqual([
    copy("share_photos.cancel"),
    copy("share_photos.share"),
  ]);
  expect(buttons[1]?.disabled).toBe(false);

  const empty = mounted(pickBar(sharing({ ids: [] })));
  const shareAtZero = [...empty.querySelectorAll("button")].at(-1);
  expect(shareAtZero?.disabled).toBe(true);
});

test("the Share button sends sharePicked and Cancel sends cancel", () => {
  const sharePicked = vi.spyOn(sharePhotos, "sharePicked").mockImplementation(() => {});
  const cancel = vi.spyOn(sharePhotos, "cancel").mockImplementation(() => {});
  const host = mounted(pickBar(sharing({ ids: ["lake"] })));
  const [cancelButton, shareButton] = host.querySelectorAll("button");
  shareButton?.click();
  cancelButton?.click();
  expect(sharePicked).toHaveBeenCalledOnce();
  expect(cancel).toHaveBeenCalledOnce();
});

test("preparing shows tried of count, with Cancel and no Share", () => {
  const host = mounted(
    pickBar(sharing({ step: "preparingFiles", ids: ["a", "b", "c"], tried: 1 })),
  );
  expect(host.querySelector('[role="status"]')?.textContent).toContain(
    copy("share_photos.preparing", { tried: 1, count: 3 }),
  );
  expect(host.querySelectorAll("button")).toHaveLength(1);
  expect(host.querySelector("button")?.textContent?.trim()).toBe(copy("share_photos.cancel"));
});

test("a tap opens the photo when not sharing, or when sharing from another album", () => {
  expect(tileTap(mine, { sharing: sharing({ step: "notSharing" }) })).toBe("open");
  expect(tileTap(elsewhere, { sharing: sharing() })).toBe("open");
});

test("a tap does nothing on somebody else's photo, or while files are prepared", () => {
  expect(tileTap(nils, { sharing: sharing() })).toBe("locked");
  expect(tileTap(mine, { sharing: sharing({ step: "preparingFiles" }) })).toBe("locked");
});

test("a tap on a picked photo puts it back, and on another own photo picks it", () => {
  expect(tileTap(mine, { sharing: sharing({ ids: ["lake"] }) })).toBe("putBack");
  expect(tileTap(mine, { sharing: sharing({ ids: ["other"] }) })).toBe("pick");
});

test("the mark is absent when not sharing from the photo's album", () => {
  const host = mounted(pickMark(mine, { sharing: sharing({ step: "notSharing" }) }));
  expect(host.children).toHaveLength(0);
  const other = mounted(pickMark(elsewhere, { sharing: sharing() }));
  expect(other.children).toHaveLength(0);
});

test("somebody else's photo gets a dimmed tile", () => {
  const host = mounted(pickMark(nils, { sharing: sharing() }));
  const dim = host.querySelector('[data-pick-mark="dimmed"]');
  expect(dim?.classList.contains("pointer-events-none")).toBe(true);
});

test("a picked own photo gets a filled check", () => {
  const host = mounted(pickMark(mine, { sharing: sharing({ ids: ["lake"] }) }));
  const check = host.querySelector('[data-pick-mark="picked"]');
  expect(check?.classList.contains("pointer-events-none")).toBe(true);
  expect(check?.querySelector("svg")).not.toBeNull();
});

test("only an own photo is a pressed or unpressed button, and only while photos of its album are picked", () => {
  expect(isPicked(mine, { sharing: sharing({ ids: ["lake"] }) })).toBe("true");
  expect(isPicked(mine, { sharing: sharing() })).toBe("false");
  expect(isPicked(nils, { sharing: sharing() })).toBe(nothing);
  expect(isPicked(elsewhere, { sharing: sharing() })).toBe(nothing);
  expect(isPicked(mine, { sharing: sharing({ step: "notSharing" }) })).toBe(nothing);
});

test("an own photo not picked gets an empty ring", () => {
  const host = mounted(pickMark(mine, { sharing: sharing() }));
  const ring = host.querySelector('[data-pick-mark="ring"]');
  expect(ring?.classList.contains("pointer-events-none")).toBe(true);
  expect(ring?.textContent).toBe("");
});

test("a share that failed nothing and opened its sheet says nothing", () => {
  sayHowSharingEnded({ shared: 2, failures: [] });
  expect(hoisted.toast).not.toHaveBeenCalled();
});

test("some failed while the sheet opened: one toast with how many were left out", () => {
  sayHowSharingEnded({ shared: 2, failures: ["x", "y"] });
  expect(hoisted.toast).toHaveBeenCalledExactlyOnceWith(
    copy("share_photos.left_out", { count: 2 }),
    {
      action: expect.objectContaining({ label: copy("error_details.copy_details") }),
    },
  );
});

test("every photo failed: one toast that nothing was shared, with Details on the first failure", () => {
  sayHowSharingEnded({ shared: 0, failures: ["disk full", "later"] });
  expect(hoisted.toast).toHaveBeenCalledOnce();
  const [message, options] = hoisted.toast.mock.calls[0] as [string, unknown];
  expect(message).toBe(copy("share_photos.not_shared"));
  expect(options).toEqual({
    action: expect.objectContaining({ label: copy("error_details.copy_details") }),
  });
});

test("the sheet did not open: Details is on sheetError, not on the first failure", () => {
  sayHowSharingEnded({ shared: 0, failures: ["first"], sheetError: "no sheet" });
  expect(hoisted.toast).toHaveBeenCalledOnce();
  const [message, options] = hoisted.toast.mock.calls[0] as [string, unknown];
  expect(message).toBe(copy("share_photos.not_shared"));
  expect(options).toEqual({
    action: expect.objectContaining({ label: copy("error_details.copy_details") }),
  });
});
