// @vitest-environment happy-dom
import { render } from "lit-html";
import { afterEach, beforeEach, expect, test, vi } from "vite-plus/test";
import { folders } from "../machines/folders-machine";
import { gallery } from "../machines/gallery-machine";
import { albumGridView } from "./gallery";
import { copy } from "../copy/copy";

const hoisted = vi.hoisted(() => ({
  gateway: { list: vi.fn(), folders: vi.fn(), restore: vi.fn() },
}));
vi.mock("../gateway", () => ({ gateway: hoisted.gateway }));

const album = (id: string, name: string) =>
  ({ id, name, role: "admin", members: [], photoCount: 0 }) as never;

function grid() {
  const host = document.createElement("div");
  render(albumGridView(), host);
  return host;
}

beforeEach(() => {
  hoisted.gateway.list.mockResolvedValue([null, { photos: [] }]);
});
afterEach(() => vi.restoreAllMocks());

test("archived albums show in Photos > Albums with no active albums", async () => {
  hoisted.gateway.folders.mockResolvedValue([
    null,
    { folders: [], archived: [album("z", "Album z")], activeFolderId: "" },
  ]);
  const host = grid();
  folders.refresh();
  gallery.load();
  await vi.waitFor(() =>
    expect(host.querySelector("[aria-label='Restore Album z']")).not.toBeNull(),
  );
  expect(host.textContent).toContain(copy("gallery.start_an_album"));
});

test("archived albums show below the grid when active albums exist", async () => {
  hoisted.gateway.folders.mockResolvedValue([
    null,
    { folders: [album("a", "Album a")], archived: [album("z", "Album z")], activeFolderId: "a" },
  ]);
  const host = grid();
  folders.refresh();
  gallery.load();
  await vi.waitFor(() => expect(host.querySelector("[data-album-card]")).not.toBeNull());
  await vi.waitFor(() =>
    expect(host.querySelector("[aria-label='Restore Album z']")).not.toBeNull(),
  );
});

test("Restore in Photos > Albums restores that album", async () => {
  hoisted.gateway.folders.mockResolvedValue([
    null,
    { folders: [album("a", "Album a")], archived: [album("z", "Album z")], activeFolderId: "a" },
  ]);
  const restore = vi.spyOn(folders, "restore");
  const host = grid();
  folders.refresh();
  gallery.load();
  await vi.waitFor(() =>
    expect(host.querySelector("[aria-label='Restore Album z']")).not.toBeNull(),
  );
  (host.querySelector("[aria-label='Restore Album z']") as HTMLButtonElement).click();
  expect(restore).toHaveBeenCalledWith("z", "Album z");
});
