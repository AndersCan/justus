// @vitest-environment happy-dom
import type { AlbumHelper, FolderSummary } from "@justus/core";
import { html, render } from "lit-html";
import { afterEach, beforeEach, describe, expect, test, vi } from "vite-plus/test";
import { foldersActor } from "../machines/folders-machine";
import { friendsActor } from "../machines/friends-machine";
import { membersChanged, presenceClockActor } from "../machines/presence-clock-machine";
import { homeComputersRow, homeComputersView } from "./home-computers";

const HOME = "a".repeat(64);
const T0 = Date.parse("2026-12-27T10:00:00Z");
const HOUR = 60 * 60_000;

function albumWith(helper: Partial<AlbumHelper>): FolderSummary {
  return {
    id: "f1",
    name: "Trip",
    role: "creator",
    helper: { identity: HOME, state: "ready", answersOnTheWay: 0, connected: false, ...helper },
  } as FolderSummary;
}

/** Lets the watched views draw again after a change. */
const settle = () => new Promise((done) => setTimeout(done, 0));

/** The clock reads `now`, as it does on a tick. */
async function clockAt(now: number) {
  vi.setSystemTime(now);
  presenceClockActor.send(membersChanged.create({ someoneNotConnected: true }));
  await settle();
}

let host: HTMLElement;

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  host = document.createElement("div");
  document.body.append(host);
  await clockAt(T0);
});

afterEach(async () => {
  presenceClockActor.send(membersChanged.create({ someoneNotConnected: false }));
  vi.useRealTimers();
  vi.restoreAllMocks();
  host.remove();
});

async function show(albums: FolderSummary[], names: Record<string, string> = {}) {
  vi.spyOn(foldersActor, "snapshot").mockReturnValue({
    context: { folders: albums, archived: [] },
  } as never);
  vi.spyOn(friendsActor, "snapshot").mockReturnValue({ context: { friends: names } } as never);
  render(html`${homeComputersRow()}<main>${homeComputersView()}</main>`, host);
  await settle();
}

/** The words of the row in Settings. */
function rowText() {
  return host.querySelector('a[href="/settings/computers"]')?.textContent?.replace(/\s+/g, " ");
}

describe("homeComputersView", () => {
  test("a connected computer reads Connected, with its album name", async () => {
    await show([albumWith({ connected: true, name: "Tablet" })]);
    expect(host.textContent).toContain("Connected");
    expect(host.textContent).toContain("Tablet");
    expect(host.textContent).not.toContain("last seen");
  });

  test("a saved friend name wins over the album name", async () => {
    await show([albumWith({ connected: true, name: "Tablet" })], { [HOME]: "Ben's desk" });
    expect(host.textContent).toContain("Ben's desk");
    expect(host.textContent).not.toContain("Tablet");
  });

  test("an unreachable computer reads Unreachable and when it was last seen", async () => {
    await show([albumWith({ connected: false, name: "Tablet", lastSeenAt: T0 - 2 * HOUR })]);
    expect(host.textContent).toContain("Unreachable");
    expect(host.textContent).toContain("last seen");
  });

  test("an unreachable computer never seen reads Unreachable, with no last seen line", async () => {
    await show([albumWith({ connected: false, name: "Tablet" })]);
    expect(host.textContent).toContain("Unreachable");
    expect(host.textContent).not.toContain("last seen");
  });

  test("no computer: one line on what adding one does", async () => {
    await show([{ id: "f1", name: "Trip", role: "creator" } as FolderSummary]);
    expect(host.textContent).toContain("A computer you add saves every album you're in.");
    const links = [...host.querySelectorAll("main a")].map((link) => link.getAttribute("href"));
    expect(links).toEqual(["/settings"]);
  });

  test("Connected becomes Unreachable as time passes, with no other event", async () => {
    await show([albumWith({ connected: false, name: "Tablet", lastSeenAt: T0 - 10_000 })]);
    expect(host.textContent).toContain("Connected");
    await clockAt(T0 + 31_000);
    expect(host.textContent).toContain("Unreachable");
    expect(host.textContent).not.toContain("Connected");
  });
});

describe("homeComputersRow", () => {
  test("says Connected, and Unreachable once 30 seconds have passed", async () => {
    await show([albumWith({ connected: false, lastSeenAt: T0 - 10_000 })]);
    expect(rowText()).toContain("Your computersConnected");
    await clockAt(T0 + 31_000);
    expect(rowText()?.trim()).toBe("Your computersUnreachable · last seen just now›");
  });

  test("says neither with no computer, or with two", async () => {
    await show([]);
    expect(rowText()).not.toMatch(/Connected|Unreachable/);
    await show([albumWith({}), albumWith({ identity: "b".repeat(64), connected: true })]);
    expect(rowText()).not.toMatch(/Connected|Unreachable/);
  });
});
