// @vitest-environment happy-dom
import { render } from "lit-html";
import { beforeAll, expect, test, vi } from "vite-plus/test";
import { folders, foldersActor } from "../machines/folders-machine";
import { gallery, galleryActor } from "../machines/gallery-machine";
import { photoAdd } from "../machines/photo-add-machine";
import { albumGridView, galleryView } from "./gallery";
import { prefs } from "../machines/prefs-machine";
import { copy } from "../copy/copy";

const hoisted = vi.hoisted(() => ({
  gateway: {
    list: vi.fn(),
    folders: vi.fn(),
    createFolder: vi.fn(),
    add: vi.fn(),
    upload: vi.fn(),
    remove: vi.fn(),
  },
}));
vi.mock("../gateway", () => ({ gateway: hoisted.gateway }));

/** Holds the next album list read until the test answers it. */
function holdAlbumList() {
  let answer: (result: unknown) => void = () => {};
  hoisted.gateway.folders.mockReturnValueOnce(new Promise((done) => (answer = done)));
  return (result: unknown) => answer(result);
}

function show(view: unknown) {
  const host = document.createElement("div");
  render(view as never, host);
  return host;
}

const all = show(galleryView({ kind: "all" }));
const mine = show(galleryView({ kind: "mine" }));
const grid = show(albumGridView());
const album = show(galleryView({ kind: "album", id: "f1" }));
const lists = [all, mine, grid];
const hosts = [...lists, album];

const foldersAt = (state: string) =>
  vi.waitFor(() => expect(foldersActor.snapshot().path[0]).toBe(state));
const galleryAt = (state: string) =>
  vi.waitFor(() => expect(galleryActor.snapshot().path[0]).toBe(state));

function expectTiles(host: HTMLElement) {
  expect(host.querySelector("[data-loading-tiles]")).not.toBeNull();
  expect(host.textContent).not.toContain(copy("gallery.no_photos_yet"));
}

function retryButton(host: HTMLElement) {
  return [...host.querySelectorAll("button")].find(
    (b) => b.textContent?.trim() === copy("error_banner.retry"),
  );
}

const noAlbums = [null, { folders: [], activeFolderId: "" }];
const oneAlbum = [
  null,
  { folders: [{ id: "f1", name: "Trip", role: "creator", members: 1 }], activeFolderId: "f1" },
];
const failed = [new Error("invoke timeout for x"), null];

let answer: (result: unknown) => void;

beforeAll(async () => {
  hoisted.gateway.list.mockResolvedValue([null, { photos: [] }]);
  gallery.load();
  await galleryAt("showingPhotos");
});

test("tiles while the album list loads, from the first frame", async () => {
  for (const host of lists) expectTiles(host);
  answer = holdAlbumList();
  folders.refresh();
  await foldersAt("loadingAlbums");
  await vi.waitFor(() => {
    for (const host of lists) expectTiles(host);
  });
  expect(album.textContent).toContain(copy("gallery.loading"));
});

function tilesLayout(host: HTMLElement) {
  const tiles = host.querySelector("[data-loading-tiles]");
  return tiles?.className;
}

test("the tiles are laid out as what comes: photos close together, album cards apart", () => {
  const photos =
    "grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5 gap-0.5 overflow-hidden rounded-xl";
  const cards = "grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-4";
  expect(lists.map(tilesLayout)).toEqual([photos, photos, cards]);
});

test("compact density lays the loading photos out in its columns", async () => {
  prefs.setDensity("compact");
  const compact = show(galleryView({ kind: "all" }));
  await vi.waitFor(() =>
    expect(tilesLayout(compact)).toBe(
      "grid grid-cols-3 sm:grid-cols-4 lg:grid-cols-6 xl:grid-cols-7 gap-0.5 overflow-hidden rounded-xl",
    ),
  );
  prefs.setDensity("comfortable");
});

test("the tiles fill a phone also with three photos in a row, and the album cards' last row of four", () => {
  const counts = lists.map((host) => host.querySelectorAll(".animate-pulse").length);
  expect(counts).toEqual([18, 18, 8]);
});

test("a failed list says so and Retry reads it again", async () => {
  answer(failed);
  await foldersAt("couldNotLoadAlbums");
  await vi.waitFor(() => {
    for (const host of hosts) {
      expect(host.querySelectorAll('[role="alert"]')).toHaveLength(1);
      expect(host.querySelector('[role="alert"]')!.textContent).toContain(
        copy("error.couldn_t_load_your_albums"),
      );
      expect(retryButton(host)).toBeDefined();
      expect(host.querySelector("[data-loading-tiles]")).toBeNull();
      expect(host.textContent).not.toContain(copy("gallery.no_photos_yet"));
    }
  });
  const reads = hoisted.gateway.folders.mock.calls.length;
  answer = holdAlbumList();
  retryButton(all)!.click();
  await vi.waitFor(() => {
    for (const host of lists) expectTiles(host);
  });
  expect(hoisted.gateway.folders).toHaveBeenCalledTimes(reads + 1);
});

test("with both lists failed, one banner shows the photos' reason and Retry reads both", async () => {
  answer(failed);
  await foldersAt("couldNotLoadAlbums");
  hoisted.gateway.list.mockResolvedValueOnce([new Error("disk full"), null]);
  gallery.load();
  await galleryAt("couldNotLoadPhotos");
  await vi.waitFor(() => {
    for (const host of hosts) {
      expect(host.querySelectorAll('[role="alert"]')).toHaveLength(1);
      expect(host.querySelector('[role="alert"] pre')!.textContent).toContain("Error: disk full");
      expect(host.textContent).not.toContain(copy("gallery.no_photos_yet"));
    }
  });
  const reads = hoisted.gateway.folders.mock.calls.length;
  const photoReads = hoisted.gateway.list.mock.calls.length;
  answer = holdAlbumList();
  retryButton(all)!.click();
  await galleryAt("showingPhotos");
  expect(hoisted.gateway.folders).toHaveBeenCalledTimes(reads + 1);
  expect(hoisted.gateway.list).toHaveBeenCalledTimes(photoReads + 1);
});

test("a phone with no albums reads No photos yet and New album", async () => {
  answer(noAlbums);
  await foldersAt("showingAlbums");
  await vi.waitFor(() => {
    for (const host of lists) {
      expect(host.textContent).toContain(copy("gallery.no_photos_yet"));
      expect(host.textContent).toContain(copy("gallery.start_an_album"));
    }
  });
  for (const host of hosts) {
    expect(host.querySelector("[data-loading-tiles]")).toBeNull();
    expect(host.querySelector('[role="alert"]')).toBeNull();
  }
});

test("with no albums, a failed create keeps New album", async () => {
  hoisted.gateway.createFolder.mockResolvedValueOnce([new Error("disk full"), null]);
  folders.create("Trip");
  await foldersAt("couldNotCreateAlbum");
  await foldersActor.settled();
  for (const host of lists) expect(host.textContent).toContain(copy("gallery.start_an_album"));
  for (const host of hosts) expect(host.querySelector('[role="alert"]')).toBeNull();
});

test("with only the photo list failed, Retry reads it again and the Albums tab adds no banner", async () => {
  hoisted.gateway.list.mockResolvedValueOnce([new Error("disk full"), null]);
  gallery.load();
  await galleryAt("couldNotLoadPhotos");
  await vi.waitFor(() => expect(retryButton(all)).toBeDefined());
  expect(grid.querySelector('[role="alert"]')).toBeNull();
  retryButton(all)!.click();
  await galleryAt("showingPhotos");
});

test("a failed re-read keeps the albums already known and adds no banner", async () => {
  hoisted.gateway.folders.mockResolvedValueOnce(oneAlbum);
  folders.refresh();
  await vi.waitFor(() => expect(grid.querySelector("[data-album-card]")).not.toBeNull());
  expect(grid.querySelector("[data-album-items]")?.textContent).toMatch(/· Only you\s*$/);
  hoisted.gateway.folders.mockResolvedValueOnce(failed);
  folders.refresh();
  await foldersAt("couldNotLoadAlbums");
  await foldersActor.settled();
  expect(grid.querySelector("[data-album-card]")).not.toBeNull();
  for (const host of hosts) expect(host.querySelector('[role="alert"]')).toBeNull();
});

test("an album notice can still be dismissed while the album list reloads", async () => {
  const left = { id: "f1", name: "Trip", role: "creator", members: 1, whoLeft: ["Ben"] };
  hoisted.gateway.folders.mockResolvedValueOnce([null, { folders: [left], activeFolderId: "f1" }]);
  folders.refresh();
  const dismiss = () =>
    album.querySelector<HTMLButtonElement>("[data-motion-key^='who-left'] button");
  await vi.waitFor(() => expect(dismiss()?.disabled).toBe(false));
  holdAlbumList();
  folders.refresh();
  await vi.waitFor(() => expect(folders.state()).toBe("loadingAlbums"));
  expect(dismiss()?.disabled).toBe(false);
});

test("a photo list that fails while a pick waits to be added shows its reason with Retry", async () => {
  let failList: (result: unknown) => void = () => {};
  hoisted.gateway.list.mockReturnValueOnce(new Promise((done) => (failList = done)));
  hoisted.gateway.add.mockReturnValueOnce(new Promise(() => {}));
  gallery.load();
  photoAdd.addMany([{ kind: "path", path: "/a.jpg", name: "a.jpg" }], "f1", "library");
  failList([new Error("disk full"), null]);
  await galleryAt("couldNotLoadPhotos");
  await vi.waitFor(() => expect(all.querySelector('[role="alert"]')).not.toBeNull());
  expect(retryButton(all)).toBeDefined();
  expect(all.textContent).not.toContain(copy("error_banner.reload_app"));
});

test("a dead photos actor offers Reload app, not Retry, even with the album list failed", async () => {
  vi.spyOn(galleryActor, "snapshot").mockReturnValue({
    ...galleryActor.snapshot(),
    path: ["__error"],
    error: { error: new Error("boom"), reason: "throw" },
  } as never);
  vi.spyOn(foldersActor, "snapshot").mockReturnValue({
    ...foldersActor.snapshot(),
    path: ["couldNotLoadAlbums"],
    context: { ...foldersActor.snapshot().context, folders: [], error: "invoke timeout for x" },
  });
  const reload = vi.spyOn(window.location, "reload").mockImplementation(() => {});
  const host = show(galleryView({ kind: "all" }));
  expect(retryButton(host)).toBeUndefined();
  const button = [...host.querySelectorAll("button")].find(
    (b) => b.textContent?.trim() === copy("error_banner.reload_app"),
  );
  button!.click();
  expect(reload).toHaveBeenCalledOnce();
});
