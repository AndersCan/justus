// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, test, vi } from "vite-plus/test";
import { render } from "lit-html";
import { albumHeader } from "./gallery";
import { CONNECTING_FOR_MS, REACH_HINT_AFTER_MS, reachHintOf } from "../utils/reach-hint";
import { PRESENCE_TICK_MS } from "../utils/presence";
import {
  membersChanged,
  presenceClockActor,
  wirePresenceClockToPage,
} from "../machines/presence-clock-machine";

vi.mock("../gateway", () => ({
  gateway: { list: vi.fn(), add: vi.fn(), upload: vi.fn(), remove: vi.fn() },
}));

const album = { id: "f1", name: "Trip", role: "member", members: 2 };
const status = {
  folder: { id: "f1" },
  members: [
    { key: "k0", name: "Me", connected: true },
    { key: "k1", name: "Ada", admin: true, connected: false },
  ],
};

function cannotReach(name: string) {
  presenceClockActor.send(membersChanged.create({ someoneNotConnected: true, unreachable: name }));
}

afterEach(() => presenceClockActor.send(membersChanged.create({ someoneNotConnected: false })));

describe("album header presence while connecting", () => {
  test("albumHeader reads the presence clock: Connecting to Ada…", () => {
    cannotReach("Ada");
    const host = document.createElement("div");
    const page = { status, folders: [album], requests: [], photos: [] };
    render(albumHeader(page as never, album as never), host);
    expect(host.textContent?.replace(/\s+/g, " ")).toContain("Connecting to Ada…");
  });

  test("before any news the first frame still says Connecting, never Nobody", () => {
    const host = document.createElement("div");
    const page = { status, folders: [album], requests: [], photos: [] };
    render(albumHeader(page as never, album as never), host);
    const text = host.textContent?.replace(/\s+/g, " ");
    expect(text).toContain("Connecting to Ada…");
    expect(text).not.toContain("Nobody connected");
  });

  test("after the first wait the header says Nobody connected", () => {
    vi.useFakeTimers();
    cannotReach("Ada");
    vi.advanceTimersByTime(CONNECTING_FOR_MS + 1);
    const host = document.createElement("div");
    const page = { status, folders: [album], requests: [], photos: [] };
    render(albumHeader(page as never, album as never), host);
    vi.useRealTimers();
    expect(host.textContent?.replace(/\s+/g, " ")).toContain("Nobody connected right now");
  });

  const textFor = (name: string) => {
    const host = document.createElement("div");
    const st = {
      folder: { id: "f1" },
      members: [
        { key: "k0", name: "Me", connected: true },
        { key: "k1", name, admin: true, connected: false },
      ],
    };
    const page = { status: st, folders: [album], requests: [], photos: [] };
    render(albumHeader(page as never, album as never), host);
    return host.textContent?.replace(/\s+/g, " ") ?? "";
  };

  test("the name comes from the album's members, not a fixed one", () => {
    expect(textFor("Maya")).toContain("Connecting to Maya…");
  });

  test("an unknown or empty name says Connecting…, never Nobody and never 'to …'", () => {
    for (const name of ["Unknown device", ""]) {
      const text = textFor(name);
      expect(text).toContain("Connecting…");
      expect(text).not.toContain("Nobody connected");
      expect(text).not.toMatch(/Connecting to/);
    }
  });

  test("once the WiFi hint shows, the header says Nobody connected", () => {
    vi.useFakeTimers();
    cannotReach("Maya");
    vi.advanceTimersByTime(REACH_HINT_AFTER_MS + 1);
    const text = textFor("Maya");
    vi.useRealTimers();
    expect(text).toContain("Nobody connected right now");
    expect(text).not.toContain("Connecting");
  });
});

describe("coming back with nobody reachable yet", () => {
  const HOUR_MS = 3_600_000;

  /** What the album says, and the hint. */
  function shown() {
    const host = document.createElement("div");
    const page = { status, folders: [album], requests: [], photos: [] };
    render(albumHeader(page as never, album as never), host);
    const text = host.textContent ?? "";
    return {
      isConnecting: text.includes("Connecting to Ada…"),
      hint: reachHintOf(presenceClockActor.snapshot().context),
    };
  }

  const connecting = { isConnecting: true, hint: null };
  const hinting = { isConnecting: false, hint: expect.stringMatching(/Can't reach Ada/) };

  /** Each is a time away from the app, up to the first thing the page does on return. */
  const returns = {
    "the device slept, and a tick comes first": () => {
      vi.setSystemTime(Date.now() + HOUR_MS);
      vi.advanceTimersByTime(PRESENCE_TICK_MS);
    },
    "the device slept, and a new status comes first": () => {
      vi.setSystemTime(Date.now() + HOUR_MS);
      cannotReach("Ada");
    },
    "a moment in another app": () => {
      document.dispatchEvent(new Event("visibilitychange"));
    },
  };

  beforeEach(() => {
    vi.useFakeTimers();
    wirePresenceClockToPage(presenceClockActor, document);
    cannotReach("Ada");
  });
  afterEach(() => void vi.useRealTimers());

  test.each(Object.entries(returns))("%s before the hint: connecting, then it", (_name, back) => {
    vi.advanceTimersByTime(CONNECTING_FOR_MS);
    expect(shown()).toEqual({ ...connecting, isConnecting: false });
    back();
    expect(shown()).toEqual(connecting);
    vi.advanceTimersByTime(CONNECTING_FOR_MS - 1);
    expect(shown()).toEqual(connecting);
    vi.advanceTimersByTime(REACH_HINT_AFTER_MS - CONNECTING_FOR_MS + 1 + PRESENCE_TICK_MS);
    expect(shown()).toEqual(hinting);
  });

  test.each(Object.entries(returns))("%s with the hint on screen: it stays", (_name, back) => {
    vi.advanceTimersByTime(REACH_HINT_AFTER_MS);
    expect(shown()).toEqual(hinting);
    back();
    expect(shown()).toEqual(hinting);
  });
});

describe("album header still-to-drop line", () => {
  const withLine = {
    folder: { id: "f1" },
    members: [
      { key: "k0", name: "Me", connected: true },
      { key: "k1", name: "Ben", connected: false, stillToDrop: ["p1"] },
    ],
  };
  const line = "Ben's phone still has a deleted photo or video.";
  const textOf = (page: object, a: object = album) => {
    const host = document.createElement("div");
    render(albumHeader(page as never, a as never), host);
    return host.textContent?.replace(/\s+/g, " ");
  };
  const base = { folders: [album], requests: [], photos: [] };

  test("renders under the header", () => {
    expect(textOf({ ...base, status: withLine })).toContain(line);
  });

  test("renders while a join request line holds the slot", () => {
    const admin = { ...album, role: "creator" };
    const request = { folderId: "f1", requestedAt: 1, requesterName: "Cy", requesterKey: "x" };
    const page = { ...base, status: withLine, requests: [request] };
    expect(textOf(page, admin)).toContain(line);
  });

  test("is absent for a removed album", () => {
    const removed = { ...album, notice: { kind: "removed" } };
    expect(textOf({ ...base, status: withLine }, removed)).not.toContain(line);
  });

  test("is absent while there is no status", () => {
    expect(textOf({ ...base, status: null })).not.toContain(line);
  });
});
