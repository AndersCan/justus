// @vitest-environment happy-dom
import { afterEach, describe, expect, test, vi } from "vite-plus/test";
import { render } from "lit-html";

const m = vi.hoisted(() => ({
  view: { asking: true, batches: [] as unknown[], count: 2, videos: 0, isCut: false },
  vm: { state: "showingAlbums", fatal: false as unknown, folders: [] as unknown[] },
  notNow: vi.fn(),
  addableAlbum: vi.fn(),
  addPicked: vi.fn(),
  addSharedVideos: vi.fn(),
  addStarted: vi.fn(),
  addEnded: vi.fn(),
  startAlbum: vi.fn(),
  actor: { snapshot: () => ({}), on: () => () => {} },
}));
vi.mock("../machines/folders-machine", async (orig) => ({
  ...(await orig<typeof import("../machines/folders-machine")>()),
  foldersViewModel: () => m.vm,
}));
vi.mock("../machines/shared-photos-machine", () => ({
  sharedPhotos: { addStarted: m.addStarted, addEnded: m.addEnded, notNow: m.notNow },
  sharedPhotosActor: m.actor,
  sharedPhotosViewOf: () => m.view,
}));
vi.mock("./photo-picker", () => ({
  addableAlbum: m.addableAlbum,
  addPicked: m.addPicked,
  addSharedVideos: m.addSharedVideos,
}));
vi.mock("./start-album", () => ({ startAlbum: m.startAlbum }));

import { copy } from "../copy/copy";
import { addToAlbum, createAndAdd, sharedPhotosSheet } from "./share-to-album";

afterEach(() => {
  vi.clearAllMocks();
  m.view = { asking: true, batches: [], count: 2, videos: 0, isCut: false };
  m.vm = { state: "showingAlbums", fatal: false, folders: [] };
});

const tick = () => new Promise((r) => setTimeout(r, 0));

function draw() {
  const host = document.createElement("div");
  render(sharedPhotosSheet(), host);
  return host;
}
const folder = { id: "s", name: "Summer", role: "creator", members: 1, addedAt: 0 };

describe("the live sheet", () => {
  test("nothing while the machine is not asking", () => {
    m.view = { ...m.view, asking: false };
    expect(draw().querySelector("dialog")).toBeNull();
  });

  test("albums not loaded yet, or loading: Loading…", () => {
    for (const state of ["albumsNotLoaded", "loadingAlbums"]) {
      m.vm = { ...m.vm, state };
      expect(draw().querySelector("[role=status]")?.textContent).toBe("Loading…");
    }
  });

  test("could not load, or fatal: the albums-not-read line", () => {
    m.vm = { ...m.vm, state: "couldNotLoadAlbums" };
    expect(draw().textContent).toContain("Your albums could not be read.");
    m.vm = { state: "showingAlbums", fatal: { message: "x" }, folders: [folder] };
    expect(draw().textContent).toContain("Your albums could not be read.");
  });

  test("listed: one row per addable album, named with the machine's count", () => {
    m.vm = { ...m.vm, folders: [folder] };
    const row = draw().querySelector("li button");
    expect(row?.getAttribute("aria-label")).toBe("Add 2 photos to Summer");
  });

  test("Not now tells the machine", () => {
    m.vm = { ...m.vm, folders: [folder] };
    draw().querySelector<HTMLButtonElement>("[data-dismiss]")!.click();
    expect(m.notNow).toHaveBeenCalledTimes(1);
  });

  test("a row adds to its album", () => {
    m.vm = { ...m.vm, folders: [folder] };
    m.addableAlbum.mockReturnValue(null);
    draw().querySelector<HTMLButtonElement>("li button")!.click();
    expect(m.addableAlbum).toHaveBeenCalledWith("s");
  });

  test("Create album asks for a name", () => {
    m.startAlbum.mockResolvedValue(null);
    draw().querySelector<HTMLButtonElement>(".ui-btn-primary")!.click();
    expect(m.startAlbum).toHaveBeenCalledTimes(1);
  });

  test("one shared photo: the name sheet asks for a name only", async () => {
    m.view = { ...m.view, count: 1 };
    m.startAlbum.mockResolvedValue(null);
    await createAndAdd();
    expect(m.startAlbum).toHaveBeenCalledTimes(1);
  });
});

describe("videos from another app", () => {
  const photo = { path: "/in/0.jpeg", name: "0.jpeg" };

  test("a share over the limit says to share the rest again, where the album is chosen", () => {
    m.view = { ...m.view, isCut: true };
    m.vm = { ...m.vm, folders: [folder] };
    const line = "You can add 200 at a time. Share the rest again.";
    expect(draw().querySelector("dialog")?.textContent).toContain(line);
    m.view = { ...m.view, isCut: false };
    expect(draw().querySelector("dialog")?.textContent).not.toContain("Only the first");
  });

  test("the row names photos and videos", () => {
    m.view = { ...m.view, videos: 1 };
    m.vm = { ...m.vm, folders: [folder] };
    expect(draw().querySelector("li button")?.getAttribute("aria-label")).toBe(
      `${copy("share_to_album.add_photos_and_videos_to", { count: 2, videos: 1 })} Summer`,
    );
  });

  test("the phone takes the videos of the shown batches once an album is chosen", async () => {
    m.view = {
      asking: true,
      batches: [{ id: "b1", photos: [photo] }],
      count: 1,
      videos: 2,
      isCut: false,
    };
    m.addableAlbum.mockReturnValue("s");
    m.addPicked.mockReturnValue(true);
    m.addSharedVideos.mockResolvedValue(true);
    addToAlbum("s");
    expect(m.addStarted).toHaveBeenCalledWith("s", 2);
    expect(m.addSharedVideos).toHaveBeenCalledWith("s", { batchIds: ["b1"], count: 2 });
    await tick();
    expect(m.addEnded).toHaveBeenCalledWith(0);
  });

  test("videos alone start no photo batch, and stay shared when the phone could not take them", async () => {
    m.view = {
      asking: true,
      batches: [{ id: "b1", photos: [] }],
      count: 0,
      videos: 2,
      isCut: false,
    };
    m.addableAlbum.mockReturnValue("s");
    m.addSharedVideos.mockResolvedValue(false);
    addToAlbum("s");
    expect(m.addPicked).not.toHaveBeenCalled();
    expect(m.addStarted).toHaveBeenCalledWith("s", 1);
    await tick();
    expect(m.addEnded).toHaveBeenCalledWith(2);
  });
});
