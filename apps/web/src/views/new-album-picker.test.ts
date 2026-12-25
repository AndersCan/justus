// @vitest-environment happy-dom
import { render } from "lit-html";
import { afterEach, beforeEach, expect, test, vi } from "vite-plus/test";
import { folders } from "../machines/folders-machine";
import { gallery } from "../machines/gallery-machine";
import { copy } from "../copy/copy";
import { albumGridView } from "./gallery";

const mocks = vi.hoisted(() => ({
  gateway: { list: vi.fn(), folders: vi.fn() },
  startAlbum: vi.fn(),
  startAdd: vi.fn(),
  inNativeShell: vi.fn(),
}));
vi.mock("../gateway", () => ({ gateway: mocks.gateway }));
vi.mock(import("./start-album"), async (importOriginal) => ({
  ...(await importOriginal()),
  startAlbum: mocks.startAlbum,
}));
vi.mock(import("./photo-picker"), async (importOriginal) => ({
  ...(await importOriginal()),
  startAdd: mocks.startAdd,
  inNativeShell: mocks.inNativeShell,
}));
beforeEach(() => {
  history.replaceState(null, "", "/albums");
  mocks.gateway.list.mockResolvedValue([null, { photos: [] }]);
  mocks.gateway.folders.mockResolvedValue([
    null,
    {
      folders: [{ id: "a", name: "Summer", role: "creator" }],
      archived: [],
      activeFolderId: "a",
    },
  ]);
  mocks.startAlbum.mockResolvedValue("new");
  mocks.startAdd.mockResolvedValue(undefined);
  mocks.inNativeShell.mockReturnValue(true);
});

afterEach(() => {
  document.body.replaceChildren();
  vi.clearAllMocks();
});

/** Taps New album on Photos > Albums. */
async function tapNewAlbum() {
  const host = document.createElement("div");
  document.body.append(host);
  render(albumGridView(), host);
  folders.refresh();
  gallery.load();
  const label = copy("gallery.new_album");
  function newAlbumButton() {
    return [...host.querySelectorAll("button")].find((button) =>
      button.textContent?.includes(label),
    );
  }
  await vi.waitFor(() => expect(newAlbumButton()).toBeDefined());
  newAlbumButton()?.click();
}

test("in the phone app a new album opens its page and then the photo picker, once", async () => {
  const pathsWhenAsked: string[] = [];
  mocks.startAdd.mockImplementation(async () => {
    pathsWhenAsked.push(location.pathname);
  });
  await tapNewAlbum();
  await vi.waitFor(() => expect(pathsWhenAsked).toEqual(["/albums/new"]));
  expect(mocks.startAdd.mock.calls).toEqual([["new"]]);
});

test("no picker when the album could not be made", async () => {
  mocks.startAlbum.mockResolvedValue(undefined);
  await tapNewAlbum();
  await vi.waitFor(() => expect(mocks.startAlbum).toHaveBeenCalledTimes(1));
  await Promise.resolve();
  expect(mocks.startAdd).not.toHaveBeenCalled();
  expect(location.pathname).toBe("/albums");
});

test("in a browser the album opens without a picker, which would need a tap", async () => {
  mocks.inNativeShell.mockReturnValue(false);
  await tapNewAlbum();
  await vi.waitFor(() => expect(location.pathname).toBe("/albums/new"));
  expect(mocks.startAdd).not.toHaveBeenCalled();
});

test("a picker that fails leaves the new album open", async () => {
  mocks.startAdd.mockRejectedValue(new Error("no picker"));
  await tapNewAlbum();
  await vi.waitFor(() => expect(mocks.startAdd).toHaveBeenCalledTimes(1));
  expect(location.pathname).toBe("/albums/new");
});
