// @vitest-environment happy-dom
import { afterEach, expect, test, vi } from "vite-plus/test";
import { foldersActor } from "../machines/folders-machine";
import { gallery, galleryActor } from "../machines/gallery-machine";
import { batchOf as batchOfAlbum, photoAdd, photoAddActor } from "../machines/photo-add-machine";
import { open } from "../machines/router-machine";
import { albumGridView, galleryView } from "./gallery";
import { copy } from "../copy/copy";

const hoisted = vi.hoisted(() => ({
  gateway: { list: vi.fn(), add: vi.fn(), upload: vi.fn(), remove: vi.fn() },
  toast: vi.fn(),
}));
vi.mock("../gateway", () => ({ gateway: hoisted.gateway }));
vi.mock("./toast", () => ({ toast: hoisted.toast }));

const batchOf = (folderId = "f1") => batchOfAlbum(photoAddActor.snapshot(), folderId);

afterEach(() => {
  for (const id of ["f1", "f9"]) photoAdd.dismiss(id);
});

test("a failed batch on the All page with no album she can add to shows no progress bar or alert", async () => {
  hoisted.gateway.list.mockResolvedValue([null, { photos: [] }]);
  gallery.load();
  await vi.waitFor(() => expect(galleryActor.snapshot().path[0]).toBe("showingPhotos"));
  open("/photos");
  hoisted.gateway.add.mockResolvedValueOnce([{ message: "boom" }, null]);
  photoAdd.addMany([{ kind: "path", path: "/a.jpg", name: "a.jpg" }], "f1", "library");
  await vi.waitFor(() => expect(batchOf()?.running).toBe(false));
  const host = document.createElement("div");
  const { render } = await import("lit-html");
  render(galleryView({ kind: "all" } as never), host);
  expect(host.querySelector('[role="progressbar"]')).toBeNull();
  expect(host.querySelector('[role="alert"]')).toBeNull();
});

const realFolders = foldersActor.snapshot();
const summer = { id: "f1", name: "Summer", role: "creator", members: 1 };

test.each(["/", "/mine", "/albums"])(
  "on %s a failed batch says so in a toast: its card is in the album",
  async (path) => {
    vi.spyOn(foldersActor, "snapshot").mockReturnValue({
      context: { folders: [summer] },
    } as never);
    hoisted.toast.mockClear();
    open(path);
    hoisted.gateway.add.mockReset();
    hoisted.gateway.add.mockResolvedValueOnce([{ message: "boom" }, null]);
    photoAdd.addMany([{ kind: "path", path: "/a.jpg", name: "a.jpg" }], "f1", "library");
    await vi.waitFor(() => expect(hoisted.toast).toHaveBeenCalledTimes(1));
    photoAdd.dismiss("f1");
  },
);

test("a clean batch ending on All toasts with Open Summer, which goes to the album", async () => {
  hoisted.toast.mockClear();
  open("/");
  hoisted.gateway.add.mockResolvedValue([
    null,
    { id: "p", name: "p.jpg", folderId: "f1", url: "u", thumbUrl: "t", addedAt: 1 },
  ]);
  photoAdd.addMany(
    [
      { kind: "path", path: "/a.jpg", name: "a.jpg" },
      { kind: "path", path: "/b.jpg", name: "b.jpg" },
    ],
    "f1",
    "library",
  );
  await vi.waitFor(() => expect(hoisted.toast).toHaveBeenCalledTimes(1));
  const options = hoisted.toast.mock.calls[0][1];
  expect(options.action.label).toBe(copy("add_photos.open_album", { album: "Summer" }));
  options.action.run();
  expect(location.pathname).toBe("/albums/f1");
});

test("Albums is the first tab, the title is for screen readers only, and only an album has Add, with the way back in place of the tabs", async () => {
  vi.spyOn(foldersActor, "snapshot").mockReturnValue({
    path: ["showingAlbums"],
    context: { ...realFolders.context, folders: [summer] },
  } as never);
  const { render } = await import("lit-html");
  const views = {
    albums: albumGridView(),
    all: galleryView({ kind: "all" }),
    mine: galleryView({ kind: "mine" }),
    album: galleryView({ kind: "album", id: "f1" }),
  };
  const shown = Object.entries(views).map(([name, view]) => {
    const host = document.createElement("div");
    render(view, host);
    return {
      name,
      title: host.querySelector("h1")?.className,
      tabs: [...host.querySelectorAll(".ui-tabs a")].map((a) => a.getAttribute("href")),
      back: host.querySelectorAll('[data-copy-id="gallery.all_albums"]').length,
      adds: host.querySelectorAll("[data-add-photos]").length,
    };
  });
  const header = { title: "sr-only", tabs: ["/albums", "/", "/mine"], back: 0 };
  expect(shown).toEqual([
    { name: "albums", ...header, adds: 0 },
    { name: "all", ...header, adds: 0 },
    { name: "mine", ...header, adds: 0 },
    { name: "album", title: "sr-only", tabs: [], back: 1, adds: 1 },
  ]);
});

test("a failed batch for an album she can only view still toasts on All", async () => {
  const viewerOnly = { id: "f9", name: "Home", role: "reader", members: 2, invite: { owner: "o" } };
  vi.spyOn(foldersActor, "snapshot").mockReturnValue({
    context: { folders: [viewerOnly] },
  } as never);
  hoisted.toast.mockClear();
  open("/");
  hoisted.gateway.add.mockReset();
  hoisted.gateway.add.mockResolvedValueOnce([{ message: "boom" }, null]);
  photoAdd.addMany([{ kind: "path", path: "/d.jpg", name: "d.jpg" }], "f9", "library");
  await vi.waitFor(() => expect(hoisted.toast).toHaveBeenCalledTimes(1));
});
