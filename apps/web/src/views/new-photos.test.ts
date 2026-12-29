import { beforeEach, describe, expect, it, vi } from "vite-plus/test";

type Fn = () => void;
const fake = <T>(state: T) => {
  const fns: Fn[] = [];
  return {
    state,
    snapshot: () => state,
    on: (_: string, o: { fn: Fn }) => fns.push(o.fn),
    change: () => fns.forEach((fn) => fn()),
  };
};
const h = vi.hoisted(() => ({
  listed: vi.fn(),
  opened: vi.fn(),
  ended: vi.fn(),
  pageFns: [] as (() => void)[],
  page: undefined as unknown,
}));
const seenA = fake({
  context: { status: "ready", known: {} as Record<string, string[]>, starting: [] as string[] },
});
const galleryA = fake({
  settled: false,
  context: { photos: [] as { id: string; folderId: string }[] },
});
const foldersA = fake({
  settled: true,
  context: { folders: [] as { id: string; notice?: { kind: string } }[] },
});

vi.mock("../machines/seen-machine", () => ({
  seen: { albumsListed: h.listed, albumOpened: h.opened, visitEnded: h.ended },
  seenActor: seenA,
  seenReady: (s: { context: { status: string } }) => s.context.status,
}));
vi.mock("../machines/gallery-machine", () => ({
  galleryActor: galleryA,
  galleryViewModel: (s: { settled: boolean }) => ({ settled: s.settled }),
}));
vi.mock("../machines/folders-machine", () => ({
  foldersActor: foldersA,
  foldersViewModel: (s: { settled: boolean }) => ({ settled: s.settled }),
}));
vi.mock("../machines/router-machine", () => ({
  currentPage: () => h.page,
  onPageChange: (fn: () => void) => h.pageFns.push(fn),
}));

await import("./new-photos");
const { refuseChangesWhile } = await import("../kid-mode/refusing");

beforeEach(() => {
  h.listed.mockClear();
  h.opened.mockClear();
  h.ended.mockClear();
  h.page = undefined;
  seenA.state.context.known = {};
  seenA.state.context.starting = [];
  galleryA.state.settled = false;
  galleryA.state.context.photos = [];
  foldersA.state.context.folders = [];
});

describe("first listing of an album", () => {
  it("lists an unknown album at once while the gallery loads, again once settled, and never a finished one", () => {
    foldersA.state.context.folders = [{ id: "f1" }, { id: "f2" }, { id: "f3" }];
    seenA.state.context.known = { f2: ["x"] };
    galleryA.state.context.photos = [
      { id: "a", folderId: "f1" },
      { id: "x", folderId: "f2" },
      { id: "y", folderId: "f2" },
    ];
    galleryA.change();
    expect(h.listed).toHaveBeenCalledTimes(1);
    expect(h.listed).toHaveBeenLastCalledWith([{ albumId: "f1", photoIds: ["a"] }], {
      settled: false,
    });
    galleryA.state.settled = true;
    galleryA.change();
    expect(h.listed).toHaveBeenCalledTimes(2);
    expect(h.listed).toHaveBeenLastCalledWith([{ albumId: "f1", photoIds: ["a"] }], {
      settled: true,
    });
    for (const [albums] of h.listed.mock.calls) {
      expect(albums.map((a: { albumId: string }) => a.albumId)).not.toContain("f2");
    }
  });

  it("sends nothing when every unknown album is empty", () => {
    foldersA.state.context.folders = [{ id: "f1" }];
    galleryA.state.settled = true;
    galleryA.change();
    expect(h.listed).not.toHaveBeenCalled();
  });
});

describe("last album", () => {
  it("remembers the album page on screen, once per visit, not one that is gone", () => {
    foldersA.state.context.folders = [{ id: "f1" }];
    galleryA.state.context.photos = [
      { id: "a", folderId: "f1" },
      { id: "z", folderId: "f2" },
    ];
    h.page = { route: "photoAlbum", params: { id: "f2" } };
    h.pageFns.forEach((fn) => fn());
    expect(h.opened).not.toHaveBeenCalled();
    galleryA.state.settled = true;
    h.page = { route: "photoAlbum", params: { id: "f1" } };
    h.pageFns.forEach((fn) => fn());
    seenA.change();
    galleryA.state.settled = false;
    galleryA.change();
    galleryA.state.settled = true;
    galleryA.change();
    expect(h.opened.mock.calls).toEqual([["f1", ["a"]]]);
  });

  it.each(["removed", "oldVersion"])("counts photos of an album only looked at (%s)", (kind) => {
    foldersA.state.context.folders = [{ id: "f1", notice: { kind } }];
    galleryA.state.context.photos = [{ id: "a", folderId: "f1" }];
    h.page = { route: "photoAlbum", params: { id: "f1" } };
    for (const change of h.pageFns) change();
    expect(h.opened.mock.calls).toEqual([["f1", ["a"]]]);
  });

  it("waits for the first photos of an album", () => {
    foldersA.state.context.folders = [{ id: "f1" }];
    h.page = { route: "photoAlbum", params: { id: "f1" } };
    h.pageFns.forEach((fn) => fn());
    galleryA.change();
    expect(h.opened).not.toHaveBeenCalled();
  });

  it("counts the photos on screen at once while the list is read again, and what that read brings when it ends", () => {
    foldersA.state.context.folders = [{ id: "f1" }];
    galleryA.state.context.photos = [{ id: "a", folderId: "f1" }];
    h.page = { route: "photoAlbum", params: { id: "f1" } };
    h.pageFns.forEach((fn) => fn());
    seenA.change();
    expect(h.opened.mock.calls).toEqual([["f1", ["a"]]]);
    galleryA.state.context.photos = [
      { id: "a", folderId: "f1" },
      { id: "b", folderId: "f1" },
    ];
    galleryA.state.settled = true;
    galleryA.change();
    seenA.change();
    expect(h.opened.mock.calls).toEqual([
      ["f1", ["a"]],
      ["f1", ["a", "b"]],
    ]);
  });
});

describe("visit", () => {
  it("leaving a page that is no album's ends the visit and counts no photos", () => {
    h.page = { route: "albums" };
    h.pageFns.forEach((fn) => fn());
    h.ended.mockClear();
    h.page = { route: "settings" };
    h.pageFns.forEach((fn) => fn());
    expect(h.ended.mock.calls).toEqual([[undefined]]);
  });

  it("leaving an album for another counts what arrived while it was open, then opens the other", () => {
    foldersA.state.context.folders = [{ id: "f1" }, { id: "f2" }];
    galleryA.state.context.photos = [
      { id: "a", folderId: "f1" },
      { id: "z", folderId: "f2" },
    ];
    galleryA.state.settled = true;
    h.page = { route: "photoAlbum", params: { id: "f1" } };
    h.pageFns.forEach((fn) => fn());
    galleryA.state.context.photos.push({ id: "b", folderId: "f1" });
    galleryA.change();
    h.ended.mockClear();
    h.page = { route: "photoAlbum", params: { id: "f2" } };
    // The list can change before the page listener hears of the new page.
    galleryA.change();
    h.pageFns.forEach((fn) => fn());
    expect(h.ended.mock.calls).toEqual([[{ albumId: "f1", photoIds: ["a", "b"] }]]);
    expect(h.opened.mock.calls).toEqual([
      ["f1", ["a"]],
      ["f2", ["z"]],
    ]);
    expect(h.ended.mock.invocationCallOrder[0]).toBeLessThan(h.opened.mock.invocationCallOrder[1]);
  });
});

describe("Kid mode", () => {
  it("leaves an album a child opens as it was, and marks it when the parent opens it", () => {
    let isKidMode = true;
    refuseChangesWhile(() => isKidMode);
    foldersA.state.context.folders = [{ id: "f1" }];
    seenA.state.context.known = { f1: [] };
    galleryA.state.context.photos = [{ id: "a", folderId: "f1" }];
    galleryA.state.settled = true;
    h.page = { route: "photoAlbum", params: { id: "f1" } };
    h.pageFns.forEach((fn) => fn());
    galleryA.change();
    expect(h.opened).not.toHaveBeenCalled();
    isKidMode = false;
    h.pageFns.forEach((fn) => fn());
    expect(h.opened).toHaveBeenCalledTimes(1);
    isKidMode = true;
    h.page = { route: "albums" };
    h.pageFns.forEach((fn) => fn());
    expect(h.ended.mock.calls.every(([album]) => album === undefined)).toBe(true);
  });
});
