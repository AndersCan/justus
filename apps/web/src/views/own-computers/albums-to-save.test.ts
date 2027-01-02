// @vitest-environment happy-dom
import type { FolderSummary } from "@justus/core";
import { html, render } from "lit-html";
import { afterEach, beforeEach, describe, expect, test, vi } from "vite-plus/test";
import { folders, foldersActor } from "../../machines/folders-machine";
import { inNativeShell } from "../photo-picker";
import { albumsToSave, albumsToSavePart } from "./albums-to-save";

vi.mock("../photo-picker", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  inNativeShell: vi.fn<() => boolean>(() => false),
}));

function savedAlbum(extra: Partial<FolderSummary> & { id: string }): FolderSummary {
  return { name: `Album ${extra.id}`, role: "creator", ...extra } as FolderSummary;
}

/** Lets the watched view draw again after a change. */
const settle = () => new Promise((done) => setTimeout(done, 0));

let host: HTMLElement;

beforeEach(() => {
  host = document.createElement("div");
  document.body.append(host);
  vi.mocked(inNativeShell).mockReturnValue(false);
});

afterEach(() => {
  vi.restoreAllMocks();
  host.remove();
});

async function show(
  folderList: FolderSummary[],
  archived: FolderSummary[] = [],
  state = "showingAlbums",
) {
  vi.spyOn(foldersActor, "snapshot").mockReturnValue({
    path: [state],
    context: { folders: folderList, archived },
  } as never);
  render(html`${albumsToSavePart()}`, host);
  await settle();
}

/** The switches of the albums, without the one for all. */
function switches() {
  return [...host.querySelectorAll<HTMLButtonElement>("button[data-album-switch]")];
}

function allSwitch() {
  return host.querySelector<HTMLButtonElement>("[data-all-albums] button");
}

describe("albumsToSave", () => {
  test("an album the person is removed from is left out", () => {
    const kept = savedAlbum({ id: "a", notice: { kind: "removed" } });
    expect(albumsToSave([kept, savedAlbum({ id: "b" })]).map((album) => album.id)).toEqual(["b"]);
  });

  test("an album kept until a day is left out", () => {
    const timed = savedAlbum({ id: "a", keptForPerson: { endsAt: 1_800_000_000_000 } });
    expect(albumsToSave([timed, savedAlbum({ id: "b" })]).map((album) => album.id)).toEqual(["b"]);
  });

  test("any other album is kept, in the order given, also one without keptForPerson", () => {
    const albums = [
      savedAlbum({ id: "c", keptForPerson: {} }),
      savedAlbum({ id: "a" }),
      savedAlbum({ id: "b", notice: { kind: "oldVersion" } }),
    ];
    expect(albumsToSave(albums).map((album) => album.id)).toEqual(["c", "a", "b"]);
  });
});

describe("albumsToSavePart", () => {
  test("no albums to save draws nothing at all, also no title", async () => {
    await show([savedAlbum({ id: "a", notice: { kind: "removed" } })]);
    expect(host.querySelector("[data-albums-to-save]")).toBeNull();
    expect(host.querySelector("h2")).toBeNull();
  });

  test("archived albums count too, so they alone draw the section", async () => {
    await show([], [savedAlbum({ id: "z" })]);
    expect(host.querySelector("[data-albums-to-save] [data-album-switch='z']")).not.toBeNull();
  });

  test("a section with a title, and one switch per album in a list", async () => {
    await show([savedAlbum({ id: "a", name: "Trip" }), savedAlbum({ id: "b", name: "Kids" })]);
    const section = host.querySelector("section[data-albums-to-save]");
    expect(section?.querySelector("h2")?.textContent?.trim()).not.toBe("");
    const list = section?.querySelector('ul[role="list"]');
    expect(list?.querySelectorAll("button[data-album-switch]").length).toBe(2);
    const first = switches()[0];
    expect(first?.getAttribute("data-album-switch")).toBe("a");
    expect(first?.querySelector("span")?.textContent).toBe("Trip");
    expect(first?.querySelector("[aria-hidden='true']")).not.toBeNull();
    expect(first?.getAttribute("type")).toBe("button");
  });

  test("aria-checked is true for an album with keepAll, false without", async () => {
    await show([savedAlbum({ id: "a", keepAll: { mobileData: false } }), savedAlbum({ id: "b" })]);
    expect(switches().map((button) => button.getAttribute("aria-checked"))).toEqual([
      "true",
      "false",
    ]);
  });

  test("a tap on an album that is on turns its keeping off", async () => {
    const setKeepAll = vi.spyOn(folders, "setKeepAll").mockReturnValue(undefined as never);
    await show([savedAlbum({ id: "a", name: "Trip", keepAll: { mobileData: false } })]);
    switches()[0]?.click();
    expect(setKeepAll).toHaveBeenCalledWith(
      { folderId: "a", isOn: false, mobileData: false },
      "Trip",
    );
  });

  test("a tap on an album that is off turns its keeping on, without mobile data in the phone app", async () => {
    const setKeepAll = vi.spyOn(folders, "setKeepAll").mockReturnValue(undefined as never);
    vi.mocked(inNativeShell).mockReturnValue(true);
    await show([savedAlbum({ id: "a", name: "Trip" })]);
    switches()[0]?.click();
    expect(setKeepAll).toHaveBeenCalledWith(
      { folderId: "a", isOn: true, mobileData: false },
      "Trip",
    );
  });

  test("a tap on an album that is off turns its keeping on, with mobile data elsewhere", async () => {
    const setKeepAll = vi.spyOn(folders, "setKeepAll").mockReturnValue(undefined as never);
    await show([savedAlbum({ id: "a", name: "Trip" })]);
    switches()[0]?.click();
    expect(setKeepAll).toHaveBeenCalledWith(
      { folderId: "a", isOn: true, mobileData: true },
      "Trip",
    );
  });

  test.each([
    ["every album is on", [true, true], "true"],
    ["one is off", [true, false], "false"],
    ["all are off", [false, false], "false"],
  ])("All albums, when %s", async (_name, states, checked) => {
    await show(
      states.map((isOn, index) => {
        return savedAlbum({ id: `f${index}`, ...(isOn && { keepAll: { mobileData: true } }) });
      }),
    );
    expect(allSwitch()?.getAttribute("aria-checked")).toBe(checked);
  });

  test("a tap on All albums switches on only the ones that are off", async () => {
    const setKeepEach = vi.spyOn(folders, "setKeepEach").mockReturnValue(undefined as never);
    const on = { keepAll: { mobileData: true } };
    await show(
      [savedAlbum({ id: "a", ...on }), savedAlbum({ id: "b" })],
      [savedAlbum({ id: "c" })],
    );
    allSwitch()?.click();
    expect(setKeepEach).toHaveBeenCalledWith(
      expect.objectContaining({ folderIds: ["b", "c"], isOn: true, mobileData: true }),
    );
  });

  test("a tap on All albums while every album is on switches each off", async () => {
    const setKeepEach = vi.spyOn(folders, "setKeepEach").mockReturnValue(undefined as never);
    const on = { keepAll: { mobileData: true } };
    await show([savedAlbum({ id: "a", ...on }), savedAlbum({ id: "b", ...on })]);
    allSwitch()?.click();
    expect(setKeepEach).toHaveBeenCalledWith(
      expect.objectContaining({ folderIds: ["a", "b"], isOn: false, mobileData: false }),
    );
  });

  test("with one album there is no switch for all", async () => {
    await show([savedAlbum({ id: "a" })]);
    expect(allSwitch()).toBeNull();
  });

  test("while the albums machine is busy every switch is disabled", async () => {
    await show([savedAlbum({ id: "a" }), savedAlbum({ id: "b" })], [], "changingAlbum");
    expect(switches().map((button) => button.disabled)).toEqual([true, true]);
  });

  test("when the albums machine is settled the switches are enabled", async () => {
    await show([savedAlbum({ id: "a" })]);
    expect(switches().map((button) => button.disabled)).toEqual([false]);
  });
});
