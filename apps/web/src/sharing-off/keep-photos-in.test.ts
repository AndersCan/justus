// @vitest-environment happy-dom
import type { FolderSummary, Photo } from "@justus/core";
import { afterEach, beforeAll, beforeEach, expect, test, vi } from "vite-plus/test";

vi.mock("../gateway", () => {
  const sent: boolean[] = [];
  const fake = {
    /** What the phone was told, in order. */
    sent,
    /** What the folders call answers. */
    list: {
      folders: [],
      archived: [],
      deleted: [],
      activeFolderId: undefined,
      asks: [],
      offers: [],
    },
    share: {
      blockScreenshots: ({ isBlocked }: { isBlocked: boolean }) => {
        fake.sent.push(isBlocked);
        return Promise.resolve([undefined, undefined]);
      },
    },
    folders: async () => [undefined, fake.list],
  };
  return { gateway: fake };
});

import { gateway } from "../gateway";
import { folders, foldersActor } from "../machines/folders-machine";
import { lightboxActor, lightboxEvents } from "../machines/lightbox-machine";
import { type AppPage, open } from "../machines/router-machine";
import {
  createScreenshotSwitch,
  isKeptIn,
  startKeepingPhotosIn,
  stopPhotoMenus,
} from "./keep-photos-in";

interface FakeGateway {
  sent: boolean[];
  list: { folders: FolderSummary[] };
}
const fake: FakeGateway = gateway as unknown as FakeGateway;

const base = { role: "creator", members: 2, shareKey: "s", driveKey: "d", addedAt: 0 } as const;
const trip: FolderSummary = {
  ...base,
  id: "trip",
  name: "Trip",
  kind: "originals",
  isSharingOff: true,
};
const home: FolderSummary = { ...base, id: "home", name: "Home", kind: "originals" };

const photo: Photo = {
  id: "beach",
  url: "/full/beach",
  name: "beach.jpg",
  mime: "image/jpeg",
  size: 1000,
  addedAt: 0,
  member: { key: "ben", name: "Ben" },
  folderId: "trip",
};

function settle(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 0));
}

/** Shows these albums on the folders list, with the given Sharing state. */
async function showAlbums(albums: FolderSummary[]): Promise<void> {
  fake.list.folders = albums;
  folders.refresh();
  await foldersActor.settled();
}

/** A page of its own, so the listeners of the app on the main document do not answer. */
function detachedPage(): Document {
  return document.implementation.createHTMLDocument("");
}

function inPhone(): void {
  Object.assign(window, { BareShell: true });
}

beforeAll(() => {
  startKeepingPhotosIn();
});

beforeEach(async () => {
  await showAlbums([trip, home]);
  inPhone();
  open("/albums");
  lightboxActor.send(lightboxEvents.closed.create());
  await settle();
  Reflect.deleteProperty(window, "BareShell");
  fake.sent.splice(0);
});

afterEach(() => {
  Reflect.deleteProperty(window, "BareShell");
  document.documentElement.removeAttribute("data-photos-kept-in");
});

test("isKeptIn: the page of an album with isSharingOff is kept in", () => {
  const page: AppPage = { route: "photoAlbum", params: { id: "trip" } };
  expect(isKeptIn({ page, photo: undefined, albums: [trip] })).toBe(true);
});

test("isKeptIn: an open photo of such an album is kept in on any page", () => {
  const page: AppPage = { route: "photoAlbums", params: {} };
  expect(isKeptIn({ page, photo: { folderId: "trip" }, albums: [trip] })).toBe(true);
});

test("isKeptIn: any other page or photo is not kept in", () => {
  const page: AppPage = { route: "photoAlbum", params: { id: "home" } };
  expect(isKeptIn({ page, photo: undefined, albums: [trip, home] })).toBe(false);
  const other: AppPage = { route: "photoAlbums", params: {} };
  expect(isKeptIn({ page: other, photo: { folderId: "home" }, albums: [trip, home] })).toBe(false);
});

test("isKeptIn: an album that is not in albums is not kept in", () => {
  const page: AppPage = { route: "photoAlbum", params: { id: "gone" } };
  expect(isKeptIn({ page, photo: undefined, albums: [trip] })).toBe(false);
});

test("createScreenshotSwitch: the first value is sent, also false", async () => {
  const sent: boolean[] = [];
  createScreenshotSwitch((isBlocked) => {
    sent.push(isBlocked);
    return Promise.resolve();
  })(false);
  await settle();
  expect(sent).toEqual([false]);
});

test("createScreenshotSwitch: the same value again is not sent", async () => {
  const sent: boolean[] = [];
  const set = createScreenshotSwitch((isBlocked) => {
    sent.push(isBlocked);
    return Promise.resolve();
  });
  set(true);
  await settle();
  set(true);
  await settle();
  expect(sent).toEqual([true]);
});

test("createScreenshotSwitch: during a call only the last of several values is sent, after it", async () => {
  let release: () => void = () => undefined;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  const sent: boolean[] = [];
  const set = createScreenshotSwitch(async (isBlocked) => {
    sent.push(isBlocked);
    if (sent.length === 1) await gate;
  });
  set(true);
  set(false);
  set(false);
  release();
  await settle();
  expect(sent).toEqual([true, false]);
});

test("createScreenshotSwitch: nothing is sent when the last value during a call is what was sent last", async () => {
  let release: () => void = () => undefined;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  const sent: boolean[] = [];
  const set = createScreenshotSwitch(async (isBlocked) => {
    sent.push(isBlocked);
    if (sent.length === 1) await gate;
  });
  set(true);
  set(false);
  set(true);
  release();
  await settle();
  expect(sent).toEqual([true]);
});

test("createScreenshotSwitch: a call that rejects is logged, and the next value is sent as usual", async () => {
  const failure = new Error("no phone");
  const sent: boolean[] = [];
  const set = createScreenshotSwitch(async (isBlocked) => {
    sent.push(isBlocked);
    if (sent.length === 1) throw failure;
  });
  const warned: unknown[][] = [];
  const warn = console.warn;
  console.warn = (...args: unknown[]) => {
    warned.push(args);
  };
  try {
    set(true);
    await settle();
    set(false);
    await settle();
  } finally {
    console.warn = warn;
  }
  expect(warned).toEqual([["justus:screenshots.not-told", failure]]);
  expect(sent).toEqual([true, false]);
});

test("stopPhotoMenus: while kept in, the menu and drag of a photo, or of a link or button around one, are stopped", () => {
  const page = detachedPage();
  page.documentElement.setAttribute("data-photos-kept-in", "");
  const stop = stopPhotoMenus(page);
  page.body.innerHTML = `<img id="a"><a id="b" href="#"><img id="c"></a><button id="d"><video id="e"></video></button>`;
  for (const id of ["a", "b", "d"]) {
    for (const type of ["contextmenu", "dragstart"]) {
      const event = new Event(type, { bubbles: true, cancelable: true });
      page.getElementById(id)?.dispatchEvent(event);
      expect(event.defaultPrevented).toBe(true);
    }
  }
  stop();
});

test("stopPhotoMenus: anything else keeps its menu", () => {
  const page = detachedPage();
  page.documentElement.setAttribute("data-photos-kept-in", "");
  const stop = stopPhotoMenus(page);
  page.body.innerHTML = `<p id="text">hi</p><a id="link" href="#">go</a>`;
  for (const id of ["text", "link"]) {
    const event = new Event("contextmenu", { bubbles: true, cancelable: true });
    page.getElementById(id)?.dispatchEvent(event);
    expect(event.defaultPrevented).toBe(false);
  }
  stop();
});

test("stopPhotoMenus: the returned function stops it", () => {
  const page = detachedPage();
  page.documentElement.setAttribute("data-photos-kept-in", "");
  const stop = stopPhotoMenus(page);
  stop();
  page.body.innerHTML = `<img id="a">`;
  const event = new Event("contextmenu", { bubbles: true, cancelable: true });
  page.getElementById("a")?.dispatchEvent(event);
  expect(event.defaultPrevented).toBe(false);
});

test("startKeepingPhotosIn: in the phone app, an album page of an album with isSharingOff blocks screenshots", async () => {
  inPhone();
  open("/albums/trip");
  await settle();
  expect(fake.sent).toEqual([true]);
  expect(document.documentElement.hasAttribute("data-photos-kept-in")).toBe(true);
});

test("startKeepingPhotosIn: in the phone app, leaving the album sends false", async () => {
  inPhone();
  open("/albums/trip");
  await settle();
  open("/albums");
  await settle();
  expect(fake.sent).toEqual([true, false]);
  expect(document.documentElement.hasAttribute("data-photos-kept-in")).toBe(false);
});

test("startKeepingPhotosIn: in the phone app, the setting going away while the album is open sends false", async () => {
  inPhone();
  open("/albums/trip");
  await settle();
  await showAlbums([{ ...trip, isSharingOff: undefined }, home]);
  await settle();
  expect(fake.sent).toEqual([true, false]);
});

test("startKeepingPhotosIn: outside the phone app nothing is sent, but the page is marked", async () => {
  open("/albums/trip");
  await settle();
  expect(fake.sent).toEqual([]);
  expect(document.documentElement.hasAttribute("data-photos-kept-in")).toBe(true);
});

test("startKeepingPhotosIn: an open photo of the album blocks screenshots in the phone app", async () => {
  inPhone();
  lightboxActor.send(lightboxEvents.opened.create({ photo, within: undefined }));
  await settle();
  expect(fake.sent).toEqual([true]);
});
