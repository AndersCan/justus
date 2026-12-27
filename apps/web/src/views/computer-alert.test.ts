// @vitest-environment happy-dom
import type { AlbumHelper, FolderSummary } from "@justus/core";
import { afterEach, beforeEach, describe, expect, test, vi } from "vite-plus/test";
import { foldersActor } from "../machines/folders-machine";
import { friendsActor } from "../machines/friends-machine";
import { membersChanged, presenceClockActor } from "../machines/presence-clock-machine";
import { alertIfComputerUnreachable } from "./computer-alert";

const HOME = "a".repeat(64);
const HOUR = 60 * 60_000;

function album(id: string, helper?: Partial<AlbumHelper>): FolderSummary {
  const off = { identity: HOME, key: "h1", name: "Home", state: "ready", answersOnTheWay: 0 };
  return {
    id,
    name: "Trip",
    role: "creator",
    ...(helper && { helper: { ...off, connected: false, ...helper } }),
  } as FolderSummary;
}

interface PhoneOptions {
  archived?: FolderSummary[];
  names?: Record<string, string>;
}

function phoneWith(folders: FolderSummary[], options: PhoneOptions = {}) {
  const { archived = [], names = {} } = options;
  vi.spyOn(foldersActor, "snapshot").mockReturnValue({ context: { folders, archived } } as never);
  vi.spyOn(friendsActor, "snapshot").mockReturnValue({ context: { friends: names } } as never);
}

/** The words of every dialog on screen: its title, text and buttons. */
function dialogs() {
  return [...document.querySelectorAll("wa-dialog")].map((dialog) =>
    [...dialog.querySelectorAll("h3, p, button")].map((part) => part.textContent?.trim()),
  );
}

const LET_IN =
  "It may not know yet who you let in, so they may get no photos from it. Justus tells it once it's back.";
const SAM_REMOVED =
  "It may not know yet that you removed Sam, so they can still get photos from it. Justus tells it once it's back.";
const SAM = { name: "Sam", keys: ["s1"] };

beforeEach(() => {
  document.body.innerHTML = "";
  // Somebody is not connected, so the clock reads the time now.
  presenceClockActor.send(membersChanged.create({ someoneNotConnected: true }));
});

afterEach(() => {
  presenceClockActor.send(membersChanged.create({ someoneNotConnected: false }));
  vi.restoreAllMocks();
});

describe("alertIfComputerUnreachable", () => {
  test("says who was removed while the computer is out of reach, with one button", () => {
    phoneWith([album("f1", {})]);
    alertIfComputerUnreachable(["f1"], { removed: SAM });
    expect(dialogs()).toEqual([["Home can't be reached", SAM_REMOVED, "OK"]]);
  });

  test("says so after somebody was let in", () => {
    phoneWith([album("f1", { lastSeenAt: Date.now() - HOUR })]);
    alertIfComputerUnreachable(["f1"]);
    expect(dialogs()).toEqual([["Home can't be reached", LET_IN, "OK"]]);
  });

  test("uses the name this phone saved for the computer", () => {
    phoneWith([album("f1", {})], { names: { [HOME]: "Ben's desk" } });
    alertIfComputerUnreachable(["f1"]);
    expect(dialogs()).toEqual([["Ben's desk can't be reached", LET_IN, "OK"]]);
  });

  test("several albums with the same computer give one alert, archived ones too", () => {
    phoneWith([album("f1", {})], { archived: [album("f2", {})] });
    alertIfComputerUnreachable(["f1", "f2"], { removed: SAM });
    expect(dialogs()).toEqual([["Home can't be reached", SAM_REMOVED, "OK"]]);
  });

  test.each([
    ["the computer is connected", [album("f1", { connected: true })]],
    ["it was connected seconds ago", [album("f1", { lastSeenAt: Date.now() - 1_000 })]],
    ["the album has no computer", [album("f1")]],
    ["only another album has one", [album("f1"), album("f2", {})]],
  ])("stays quiet when %s", (_case, folders) => {
    phoneWith(folders);
    alertIfComputerUnreachable(["f1"], { removed: SAM });
    expect(dialogs()).toEqual([]);
  });

  test("stays quiet when the computer itself was removed", () => {
    phoneWith([album("f1", {})]);
    alertIfComputerUnreachable(["f1"], { removed: { name: "Home", keys: ["h1"] } });
    expect(dialogs()).toEqual([]);
  });
});
