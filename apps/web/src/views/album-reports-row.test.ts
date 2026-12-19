// @vitest-environment happy-dom
import { beforeEach, describe, expect, test, vi } from "vite-plus/test";
import { html, render } from "lit-html";
import type { SyncStatus } from "@justus/core";
import { flags, flagsList, flagsSheetOpen } from "../machines/flags-machine";
import { people } from "../machines/people-machine";
import { statusSeen, syncActor } from "../machines/sync-machine";
import { albumView } from "./album";

vi.mock("../machines/flags-machine", async (importOriginal) => ({
  ...(await importOriginal()),
  flagsList: vi.fn(() => []),
  flagsSheetOpen: vi.fn(() => false),
}));

vi.mock("./reports-sheet.ts", () => ({
  reportsSheet: () => html`<div data-reports-sheet></div>`,
}));

vi.mock("./toast", () => ({ toast: vi.fn() }));
vi.mock("./hand-over-sheet", () => ({ chooseNewAdmin: vi.fn() }));
vi.mock("./confirm", () => ({ confirmAction: vi.fn().mockResolvedValue(true) }));

vi.mock("../gateway", () => ({
  gateway: {
    friends: {
      list: vi.fn(async () => [null, { friends: [] }]),
      add: vi.fn(),
    },
    folders: vi.fn(),
    requests: vi.fn().mockResolvedValue([null, { requests: [] }]),
    respond: vi.fn().mockResolvedValue([null, { ok: true }]),
    flags: vi.fn().mockResolvedValue([null, { flags: [] }]),
    logs: { view: vi.fn(), clear: vi.fn() },
    media: { pickMany: vi.fn() },
    list: vi.fn().mockResolvedValue([null, { photos: [] }]),
  },
}));

const reportsRow = (host: HTMLElement) =>
  host.querySelector<HTMLButtonElement>("[data-reports-row]");

const statusFor = (role: string) =>
  ({
    name: "Me",
    peers: 1,
    photos: 0,
    driveKey: "d",
    discoveryKey: "dk",
    members: [{ key: "k0", name: "Me", admin: true, connected: true, color: 0 }],
    folder: { id: "f1", name: "Trip", role, shareKey: "s", driveKey: "d", members: 1 },
  }) as unknown as SyncStatus;

const open = (role: string) => {
  syncActor.send(statusSeen.create({ status: statusFor(role) }));
  people.open();
  const host = document.createElement("div");
  render(albumView("f1"), host);
  return host;
};

beforeEach(() => {
  vi.mocked(flagsList).mockReset().mockReturnValue([]);
  vi.mocked(flagsSheetOpen).mockReset().mockReturnValue(false);
  vi.restoreAllMocks();
});

describe("Reports row on the album page", () => {
  test("an Admin sees the row with the count of reports and the album's reports are loaded", () => {
    vi.mocked(flagsList).mockReturnValue([{ id: "r1" }, { id: "r2" }] as never);
    const loadSpy = vi.spyOn(flags, "load").mockImplementation(() => {});
    const host = open("creator");
    expect(loadSpy).toHaveBeenCalledWith("f1");
    const row = reportsRow(host);
    expect(row).not.toBeNull();
    expect(row!.textContent).toContain("Reports");
    expect(row!.textContent).toContain("2");
  });

  test("the row is hidden for an Admin when there are no reports", () => {
    vi.mocked(flagsList).mockReturnValue([]);
    expect(reportsRow(open("creator"))).toBeNull();
  });

  test("the row is hidden for a non-Admin even when reports exist", () => {
    vi.mocked(flagsList).mockReturnValue([{ id: "r1" }] as never);
    const loadSpy = vi.spyOn(flags, "load").mockImplementation(() => {});
    expect(reportsRow(open("reader"))).toBeNull();
    expect(loadSpy).not.toHaveBeenCalled();
  });

  test("tapping the row opens the Reports sheet", () => {
    vi.mocked(flagsList).mockReturnValue([{ id: "r1" }] as never);
    vi.spyOn(flags, "load").mockImplementation(() => {});
    const openSpy = vi.spyOn(flags, "openSheet").mockImplementation(() => {});
    reportsRow(open("creator"))!.click();
    expect(openSpy).toHaveBeenCalledTimes(1);
  });
});
