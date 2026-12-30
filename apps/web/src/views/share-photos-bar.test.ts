// @vitest-environment happy-dom
import { afterEach, beforeEach, expect, test, vi } from "vite-plus/test";
import { nothing, render } from "lit-html";
import { type Photo, SAVE_NO_SPACE, SAVE_NOT_ALLOWED, SAVE_WRONG_TYPE } from "@justus/core";

const hoisted = vi.hoisted(() => ({ toast: vi.fn() }));
vi.mock("../gateway", () => ({ gateway: {} }));
vi.mock("./toast", () => ({ toast: hoisted.toast }));

import { copy } from "../copy/copy";
import {
  canSaveOut,
  canShareOut,
  pickOf,
  sharePhotos,
} from "../machines/share-photos/share-photos";
import type { Failure } from "../machines/share-photos/share-photos-machine";
import {
  isPicked,
  pickBar,
  pickMark,
  sayHowSharingEnded,
  tileTap,
  type SharingNow,
} from "./share-photos-bar";

const me = { key: "me", name: "Maya" };
const other = { key: "nils", name: "Nils" };
const mine = { id: "lake", mine: true, folderId: "hytta", addedAt: 1, member: me } as Photo;
const nils = { id: "nils", mine: false, folderId: "hytta", addedAt: 2, member: other } as Photo;
const elsewhere = { id: "fire", mine: true, folderId: "family", addedAt: 3, member: me } as Photo;
const video = {} as NonNullable<Photo["video"]>;

function sharing(over: Partial<SharingNow> = {}): SharingNow {
  return {
    step: "pickingPhotos",
    folderId: "hytta",
    kind: undefined,
    photos: [],
    tried: 0,
    ...over,
  };
}

/** The desktop app's page has the key it was handed, and is no phone app. */
function actAsDesktopApp() {
  Reflect.deleteProperty(window, "BareShell");
  Object.assign(window, { __ekrooh: { bootstrap: "key" } });
}

function buttonsOf(host: HTMLElement) {
  return [...host.querySelectorAll("button")].map((button) => button.textContent?.trim());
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
  Reflect.deleteProperty(window, "__ekrooh");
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
  const host = mounted(pickBar(sharing({ photos: [pickOf(mine)] })));
  expect(host.querySelector('[role="status"]')?.textContent).toContain(
    copy("share_photos.picked", { count: 1 }),
  );
  const buttons = [...host.querySelectorAll("button")];
  expect(buttons.map((b) => b.textContent?.trim())).toEqual([
    copy("share_photos.cancel"),
    copy("share_photos.share"),
  ]);
  expect(buttons[1]?.disabled).toBe(false);

  const empty = mounted(pickBar(sharing({ photos: [] })));
  const shareAtZero = [...empty.querySelectorAll("button")].at(-1);
  expect(shareAtZero?.disabled).toBe(true);
});

test("the Share button sends what was picked to share, and Cancel sends cancel", () => {
  const sendPicked = vi.spyOn(sharePhotos, "sendPicked").mockImplementation(() => {});
  const cancel = vi.spyOn(sharePhotos, "cancel").mockImplementation(() => {});
  const host = mounted(pickBar(sharing({ photos: [pickOf(mine)] })));
  const [cancelButton, shareButton] = host.querySelectorAll("button");
  shareButton?.click();
  cancelButton?.click();
  expect(sendPicked).toHaveBeenCalledExactlyOnceWith("share");
  expect(cancel).toHaveBeenCalledOnce();
});

test("preparing one photo or video shows no count", () => {
  const host = mounted(pickBar(sharing({ step: "preparingFiles", photos: [pickOf(mine)] })));
  expect(host.querySelector("[role=status]")?.textContent).toBe("Getting it ready…");
});

test("preparing shows tried of count, with Cancel and no Share", () => {
  const host = mounted(
    pickBar(
      sharing({ step: "preparingFiles", photos: [mine, nils, elsewhere].map(pickOf), tried: 1 }),
    ),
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
  expect(tileTap(mine, { sharing: sharing({ photos: [pickOf(mine)] }) })).toBe("putBack");
  expect(tileTap(mine, { sharing: sharing({ photos: [pickOf(elsewhere)] }) })).toBe("pick");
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
  const host = mounted(pickMark(mine, { sharing: sharing({ photos: [pickOf(mine)] }) }));
  const check = host.querySelector('[data-pick-mark="picked"]');
  expect(check?.classList.contains("pointer-events-none")).toBe(true);
  expect(check?.querySelector("svg")).not.toBeNull();
});

test("only an own photo is a pressed or unpressed button, and only while photos of its album are picked", () => {
  expect(isPicked(mine, { sharing: sharing({ photos: [pickOf(mine)] }) })).toBe("true");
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

test("in an Originals album a phone has Save and Share, and Save saves", () => {
  const sendPicked = vi.spyOn(sharePhotos, "sendPicked").mockImplementation(() => {});
  const host = mounted(pickBar(sharing({ kind: "originals", photos: [pickOf(nils)] })));
  expect(buttonsOf(host)).toEqual(["Cancel", "Save", "Share"]);
  host.querySelectorAll("button")[1]?.click();
  expect(sendPicked).toHaveBeenCalledExactlyOnceWith("save");
});

test("in an Originals album a computer has only Save", () => {
  actAsDesktopApp();
  const host = mounted(pickBar(sharing({ kind: "originals", photos: [pickOf(nils)] })));
  expect(buttonsOf(host)).toEqual(["Cancel", "Save"]);
});

test("in an Originals album everybody's photos go out, and of videos only your own", () => {
  const originals = { kind: "originals" as const };
  const all = [mine, nils, { ...mine, video }, { ...nils, video }];
  expect(all.map((photo) => canShareOut(photo, originals))).toEqual([true, true, true, false]);
  expect(all.map((photo) => canSaveOut(photo, originals))).toEqual([true, true, true, false]);
});

test("while the Admin has Sharing off for a person, only their own photos go out of an Originals album", () => {
  const off = { kind: "originals" as const, isSharingOff: true };
  const fromOldPhone = { ...nils, fromOldPhone: true as const };
  const ofPerson = { ...nils, isOfPerson: true as const };
  const all = [mine, nils, fromOldPhone, ofPerson];
  expect(all.map((photo) => canShareOut(photo, off))).toEqual([true, false, true, true]);
  expect(all.map((photo) => canSaveOut(photo, off))).toEqual([true, false, true, true]);
});

test("in an album of smaller copies only your own go out, and nothing is saved", () => {
  const copies = { kind: undefined };
  expect([mine, nils].map((photo) => canShareOut(photo, copies))).toEqual([true, false]);
  expect([mine, nils].map((photo) => canSaveOut(photo, copies))).toEqual([false, false]);
});

test("nothing goes out of an album this Justus cannot read the kind of", () => {
  for (const kind of ["newer", "unread"] as const) {
    expect(canShareOut(mine, { kind }) || canSaveOut(mine, { kind })).toBe(false);
  }
});

test("a computer saves originals and shares nothing; a page in a browser does neither", () => {
  const can = () =>
    ([undefined, "originals"] as const).map((kind) => [
      canShareOut(mine, { kind }),
      canSaveOut(mine, { kind }),
    ]);
  actAsDesktopApp();
  const onComputer = can();
  Reflect.deleteProperty(window, "__ekrooh");
  expect({ onComputer, inBrowser: can() }).toEqual({
    onComputer: [
      [false, false],
      [false, true],
    ],
    inBrowser: [
      [false, false],
      [false, false],
    ],
  });
});

test("of two photos with the same id, only the one that was picked is marked", () => {
  const copied = { ...nils, id: mine.id };
  const picked = sharing({ kind: "originals", photos: [pickOf(copied)] });
  expect(isPicked(copied, { sharing: picked })).toBe("true");
  expect(isPicked(mine, { sharing: picked })).toBe("false");
  expect(tileTap(mine, { sharing: picked })).toBe("pick");
});

const notHere: Failure = { code: "justus.photos/original-not-here", message: "not here" };
const damaged: Failure = { code: "justus.photos/original-damaged", message: "damaged" };
const full: Failure = { code: "justus.photos/video-no-space", message: "full" };
const unknown: Failure = { code: "", message: "later" };
const withDetails = {
  action: expect.objectContaining({ label: copy("error_details.copy_details") }),
};

test("a share that failed nothing and opened its sheet says nothing", () => {
  sayHowSharingEnded({ aim: "share", sent: 2, failures: [] });
  expect(hoisted.toast).not.toHaveBeenCalled();
});

test("a save says how many files Photos has no place for, beside the ones left out before", () => {
  sayHowSharingEnded({ aim: "save", sent: 3, failures: [], refused: 2 });
  sayHowSharingEnded({ aim: "save", sent: 1, failures: [damaged], refused: 1 });
  expect(hoisted.toast.mock.calls.map(([said]) => said)).toEqual([
    "3 saved. 2 left out. Photos can't hold that kind of file. Use Share instead.",
    "1 saved. 1 left out. The file is damaged. 1 left out. Photos can't hold that kind of file. Use Share instead.",
  ]);
});

test("a save says how many, and on a computer where they are", () => {
  sayHowSharingEnded({ aim: "save", sent: 2, failures: [] });
  actAsDesktopApp();
  sayHowSharingEnded({ aim: "save", sent: 2, failures: [] });
  expect(hoisted.toast.mock.calls).toEqual([
    ["2 saved.", {}],
    ["2 saved to Downloads.", {}],
  ]);
});

test.each([
  {
    ended: "some were shared",
    tally: { aim: "share", sent: 2, failures: [unknown, unknown] },
    said: "2 left out.",
  },
  {
    ended: "some were saved, and two reasons left the others out",
    tally: { aim: "save", sent: 3, failures: [notHere, damaged, notHere] },
    said: "3 saved. 2 left out. No phone with them is connected. 1 left out. The file is damaged.",
  },
  {
    ended: "nobody who has the only photo is connected",
    tally: { aim: "save", sent: 0, failures: [notHere] },
    said: "Couldn't save. No phone with it is connected.",
  },
  {
    ended: "the phone is full before anything is ready",
    tally: { aim: "share", sent: 0, failures: [full, full] },
    said: "Couldn't share. There isn't enough free space.",
  },
  {
    ended: "nothing was ready, for two reasons",
    tally: { aim: "save", sent: 0, failures: [notHere, damaged] },
    said: "Couldn't save. 1 left out. No phone with it is connected. 1 left out. The file is damaged.",
  },
  {
    ended: "every photo failed for no reason a person can use",
    tally: { aim: "share", sent: 0, failures: [unknown, unknown] },
    said: "Couldn't share. Try again.",
  },
  {
    ended: "the phone does not let Justus add to Photos",
    tally: {
      aim: "save",
      sent: 0,
      failures: [],
      lastError: { ...unknown, code: SAVE_NOT_ALLOWED },
    },
    said: "Couldn't save. Allow Justus in Settings › Justus › Photos.",
  },
  {
    ended: "the phone is full while the files are saved",
    tally: { aim: "save", sent: 0, failures: [], lastError: { ...unknown, code: SAVE_NO_SPACE } },
    said: "Couldn't save. There isn't enough free space.",
  },
  {
    ended: "the computer is full while the files are saved",
    tally: { aim: "save", sent: 0, failures: [], lastError: full },
    said: "Couldn't save. There isn't enough free space.",
  },
  {
    ended: "Photos takes none of the files",
    tally: { aim: "save", sent: 0, failures: [], lastError: { ...unknown, code: SAVE_WRONG_TYPE } },
    said: "Couldn't save. Photos can't hold that kind of file. Use Share instead.",
  },
  {
    ended: "the save failed",
    tally: { aim: "save", sent: 0, failures: [notHere], lastError: unknown },
    said: "Couldn't save. Try again.",
  },
] as const)("one toast with Copy details when $ended", ({ tally, said }) => {
  sayHowSharingEnded({ ...tally, failures: [...tally.failures] });
  expect(hoisted.toast).toHaveBeenCalledExactlyOnceWith(said, withDetails);
});
