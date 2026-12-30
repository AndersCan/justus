// @vitest-environment happy-dom
import { CoreError, ErrorCode } from "@ekrooh/bare/core";
import type { Photo, StatusBarArgs } from "@justus/core";
import { afterAll, beforeAll, beforeEach, expect, test, vi } from "vite-plus/test";

const phone = vi.hoisted(() => ({ told: new Array<unknown>() }));

vi.mock("../gateway", () => ({
  gateway: {
    share: {
      statusBar: (args: unknown) => {
        phone.told.push(args);
        return Promise.resolve([undefined, args]);
      },
    },
  },
}));

import { lightboxActor, lightboxEvents } from "../machines/lightbox-machine";
import { applyTheme } from "../utils/theme";
import { createStatusBarTeller, startTellingStatusBar, statusBarFor } from "./tell-status-bar";

const LIGHT: StatusBarArgs = { isDark: false, theme: "light" };
const DARK: StatusBarArgs = { isDark: true, theme: "dark" };
const VIEWER_ON_LIGHT: StatusBarArgs = { isDark: true, theme: "light" };
const AUTO_LIGHT: StatusBarArgs = { isDark: false, theme: "system" };
const AUTO_DARK: StatusBarArgs = { isDark: true, theme: "system" };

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

/** The phone's own light or dark mode, as the page is told of it. */
const preferred = Object.assign(new EventTarget(), { matches: false });

function preferDark(isDark: boolean): void {
  preferred.matches = isDark;
  preferred.dispatchEvent(new Event("change"));
}

function settle(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 0));
}

function wait(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function openViewer(): void {
  lightboxActor.send(lightboxEvents.opened.create({ photo, within: undefined }));
}

function closeViewer(): void {
  lightboxActor.send(lightboxEvents.closed.create());
}

beforeAll(() => {
  vi.stubGlobal("matchMedia", () => preferred);
  startTellingStatusBar();
  Object.assign(window, { BareShell: true });
  startTellingStatusBar();
});

beforeEach(async () => {
  closeViewer();
  applyTheme("light");
  preferDark(false);
  await settle();
  phone.told.splice(0);
});

afterAll(() => {
  Reflect.deleteProperty(window, "BareShell");
  vi.unstubAllGlobals();
});

test.each([
  { theme: "system", isDarkPreferred: false, page: AUTO_LIGHT, viewer: AUTO_DARK },
  { theme: "system", isDarkPreferred: true, page: AUTO_DARK, viewer: AUTO_DARK },
  { theme: "light", isDarkPreferred: false, page: LIGHT, viewer: VIEWER_ON_LIGHT },
  { theme: "light", isDarkPreferred: true, page: LIGHT, viewer: VIEWER_ON_LIGHT },
  { theme: "dark", isDarkPreferred: false, page: DARK, viewer: DARK },
  { theme: "dark", isDarkPreferred: true, page: DARK, viewer: DARK },
] as const)(
  "statusBarFor: theme $theme, dark preferred $isDarkPreferred",
  ({ theme, isDarkPreferred, page, viewer }) => {
    expect(statusBarFor({ theme, isDarkPreferred, isViewerOpen: false })).toEqual(page);
    expect(statusBarFor({ theme, isDarkPreferred, isViewerOpen: true })).toEqual(viewer);
  },
);

test("createStatusBarTeller: the first value is sent, also a light one, and the same again is not", async () => {
  const told: StatusBarArgs[] = [];
  const tell = createStatusBarTeller((args) => {
    told.push(args);
    return Promise.resolve(undefined);
  });
  tell({ ...LIGHT });
  tell({ ...LIGHT });
  await settle();
  expect(told).toEqual([LIGHT]);
});

test("createStatusBarTeller: a value during a call is sent after it", async () => {
  let release: () => void = () => undefined;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  const told: StatusBarArgs[] = [];
  const tell = createStatusBarTeller(async (args) => {
    told.push(args);
    if (told.length === 1) await gate;
    return undefined;
  });
  tell(VIEWER_ON_LIGHT);
  tell(LIGHT);
  await settle();
  expect(told).toEqual([VIEWER_ON_LIGHT]);
  release();
  await settle();
  expect(told).toEqual([VIEWER_ON_LIGHT, LIGHT]);
});

test("createStatusBarTeller: a phone that does not know the message is told once, any other failure changes nothing", async () => {
  async function toldWhenAnswering(code: ErrorCode): Promise<number> {
    let count = 0;
    const tell = createStatusBarTeller(() => {
      count += 1;
      return Promise.resolve(new CoreError(code, "no"));
    });
    tell(LIGHT);
    await settle();
    tell(DARK);
    await settle();
    return count;
  }
  expect(await toldWhenAnswering(ErrorCode.UNSUPPORTED_CAPABILITY)).toBe(1);
  expect(await toldWhenAnswering(ErrorCode.TIMEOUT)).toBe(2);
});

// The first start in `beforeAll` runs outside the phone app: had it sent too, each value here would come twice.
test("startTellingStatusBar: opening and closing the viewer, once each and only in the phone app", async () => {
  openViewer();
  await settle();
  closeViewer();
  await settle();
  expect(phone.told).toEqual([VIEWER_ON_LIGHT, LIGHT]);
});

test("startTellingStatusBar: the theme changes while the app is open", async () => {
  applyTheme("dark");
  await settle();
  openViewer();
  closeViewer();
  await settle();
  applyTheme("light");
  await settle();
  expect(phone.told).toEqual([DARK, LIGHT]);
});

test("startTellingStatusBar: the phone turns dark, which only Auto follows", async () => {
  preferDark(true);
  await settle();
  expect(phone.told).toEqual([]);
  applyTheme("system");
  await settle();
  preferDark(false);
  await settle();
  expect(phone.told).toEqual([AUTO_DARK, AUTO_LIGHT]);
});

// The phone would otherwise go on with the old choice, as the page looks the same.
test("startTellingStatusBar: a choice that changes nothing on the page is told too", async () => {
  applyTheme("system");
  await settle();
  preferDark(true);
  await settle();
  applyTheme("dark");
  await settle();
  expect(phone.told).toEqual([AUTO_LIGHT, AUTO_DARK, DARK]);
});

test("createStatusBarTeller: a failed or rejected call is sent again when the same value comes, and a rejection does not stop the next", async () => {
  const told: StatusBarArgs[] = [];
  let answer: () => Promise<CoreError | undefined> = () => Promise.reject(new Error("bridge"));
  const tell = createStatusBarTeller((args) => {
    told.push(args);
    return answer();
  });
  tell(DARK);
  await settle();
  tell(LIGHT);
  await settle();
  expect(told).toEqual([DARK, LIGHT]);
  answer = () => Promise.resolve(new CoreError(ErrorCode.TIMEOUT, "slow"));
  tell(DARK);
  await settle();
  answer = () => Promise.resolve(undefined);
  tell(DARK);
  await settle();
  expect(told).toEqual([DARK, LIGHT, DARK, DARK]);
});

test("createStatusBarTeller: a failed value does not undo a newer one that is queued, so the newer one is not sent again", async () => {
  const told: StatusBarArgs[] = [];
  let release: () => void = () => undefined;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  const tell = createStatusBarTeller(
    async (args) => {
      told.push(args);
      if (told.length === 1) await gate;
      return told.length === 1 ? new CoreError(ErrorCode.TIMEOUT, "slow") : undefined;
    },
    { retryMs: 0 },
  );
  tell(DARK);
  tell(LIGHT);
  release();
  await settle();
  tell(LIGHT);
  await settle();
  expect(told).toEqual([DARK, LIGHT]);
});

test("createStatusBarTeller: a failed value is tried again without a new change, until it arrives", async () => {
  const told: StatusBarArgs[] = [];
  const tell = createStatusBarTeller(
    (args) => {
      told.push(args);
      return Promise.resolve(
        told.length < 3 ? new CoreError(ErrorCode.TIMEOUT, "slow") : undefined,
      );
    },
    { retryMs: 5 },
  );
  tell(DARK);
  await wait(50);
  expect(told).toEqual([DARK, DARK, DARK]);
  tell(DARK);
  await wait(50);
  expect(told).toEqual([DARK, DARK, DARK]);
});

test("createStatusBarTeller: a value that keeps failing is tried a few times, then left alone", async () => {
  const told: StatusBarArgs[] = [];
  const tell = createStatusBarTeller(
    (args) => {
      told.push(args);
      return Promise.resolve(new CoreError(ErrorCode.TIMEOUT, "slow"));
    },
    { retryMs: 1 },
  );
  tell(DARK);
  await wait(50);
  expect(told).toEqual([DARK, DARK, DARK, DARK]);
});
