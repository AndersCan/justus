// @vitest-environment happy-dom
import { afterEach, describe, expect, test, vi } from "vite-plus/test";
import { render } from "lit-html";
import type { FolderSummary, SharedBatch } from "@justus/core";

const mocks = vi.hoisted(() => ({
  addableAlbum: vi.fn(),
  addPicked: vi.fn(),
  startAlbum: vi.fn(),
  open: vi.fn(),
  addStarted: vi.fn(),
  notNow: vi.fn(),
  originals: false,
  agree: vi.fn(),
  batches: [] as SharedBatch[],
  videos: 0,
  addSharedVideos: vi.fn(),
}));
vi.mock("./photo-picker", () => ({
  addableAlbum: mocks.addableAlbum,
  addPicked: mocks.addPicked,
  addSharedVideos: mocks.addSharedVideos,
}));
vi.mock("./originals", () => ({
  holdsOriginals: () => mocks.originals,
  agreeToAddOriginals: mocks.agree,
}));
vi.mock("./start-album", () => ({ startAlbum: mocks.startAlbum }));
vi.mock("../machines/router-machine", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../machines/router-machine")>()),
  open: mocks.open,
}));
vi.mock("../machines/shared-photos-machine", () => ({
  sharedPhotos: { addStarted: mocks.addStarted, addEnded: vi.fn(), notNow: mocks.notNow },
  sharedPhotosActor: { snapshot: () => ({}) },
  sharedPhotosViewOf: () => ({
    asking: true,
    batches: mocks.batches,
    count: 3,
    videos: mocks.videos,
  }),
}));

import { addableAlbums, addToAlbum, createAndAdd, shareSheetPanel } from "./share-to-album";

afterEach(() => {
  mocks.originals = false;
  mocks.videos = 0;
  vi.clearAllMocks();
});

function folder(id: string, over: Partial<FolderSummary> = {}): FolderSummary {
  return {
    id,
    name: id,
    role: "creator",
    shareKey: "k",
    driveKey: "d",
    members: 3,
    addedAt: 0,
    ...over,
  } as FolderSummary;
}

const on = { add: vi.fn(), create: vi.fn(), notNow: vi.fn() };

function draw(v: Parameters<typeof shareSheetPanel>[0]) {
  const host = document.createElement("div");
  render(shareSheetPanel(v, on), host);
  return host;
}
const buttons = (host: HTMLElement) =>
  Array.from(host.querySelectorAll("button")).map((b) => b.textContent?.trim());

describe("addableAlbums", () => {
  test("creator and member in; pending, reader and removed out; order kept", () => {
    const albums = [
      folder("b"),
      folder("pending", { role: "member", pending: true } as never),
      folder("a", { role: "member" } as never),
      folder("viewer", { role: "reader" }),
      folder("gone", { notice: { kind: "removed" } as never }),
    ];
    expect(addableAlbums(albums).map((f) => f.id)).toEqual(["b", "a"]);
  });
});

describe("shareSheetPanel", () => {
  test("two albums: heading, one named button per album, first focused, no Create album", () => {
    const host = draw({ count: 3, albums: [folder("Summer"), folder("Home")] });
    expect(host.querySelector("h3")?.textContent).toBe("Add 3 photos to");
    const rows = host.querySelectorAll("li button");
    expect(rows[0]?.getAttribute("aria-label")).toBe("Add 3 photos to Summer");
    expect(rows[1]?.getAttribute("aria-label")).toBe("Add 3 photos to Home");
    expect(rows[0]?.textContent).toContain("Yours · Goes to 2 phones");
    expect(rows[0]?.hasAttribute("autofocus")).toBe(true);
    expect(rows[1]?.hasAttribute("autofocus")).toBe(false);
    expect(buttons(host)).not.toContain("Create album");
    expect(rows[0]?.querySelector("span.line-clamp-2")?.textContent).toBe("Summer");
  });

  test("a row says how many other phones the photos go to: none, or one", () => {
    const host = draw({
      count: 3,
      albums: [folder("Solo", { members: 1 }), folder("Pair", { role: "member", members: 2 })],
      computers: [],
    });
    const lines = Array.from(host.querySelectorAll("li button span.text-xs")).map((s) =>
      s.textContent?.trim(),
    );
    expect(lines).toEqual([
      "Yours · Only on your phone",
      "Can add photos and videos · Goes to 1 phone",
    ]);
    // The line wraps: cut off, it would not say how many phones.
    expect(host.querySelector("li button span.text-xs")?.classList.contains("truncate")).toBe(
      false,
    );
  });

  test("with a computer of her own, photos in an album nobody else is in go there", () => {
    const albums = [folder("Solo", { members: 1 }), folder("Trio", { members: 3 })];
    const host = draw({ count: 3, albums, computers: ["Home Mac"] });
    const lines = Array.from(host.querySelectorAll("li button span.text-xs"), (line) => {
      return line.textContent?.trim();
    });
    expect(lines).toEqual(["Yours · Saves to Home Mac", "Yours · Goes to 2 phones"]);
  });

  test("nobody is told where photos go before the computers are read", () => {
    const host = draw({ count: 3, albums: [folder("Solo", { members: 1 })] });
    expect(host.querySelector("li button span.text-xs")?.textContent?.trim()).toBe("Yours");
  });

  test("one photo reads singular", () => {
    const host = draw({ count: 1, albums: [folder("Summer")] });
    expect(host.querySelector("h3")?.textContent).toBe("Add 1 photo to");
  });

  test("no album to add to: one line and Create album", () => {
    const host = draw({ count: 3, albums: [] });
    expect(host.textContent).toContain("No album you can add to");
    expect(buttons(host)).toEqual(["Not now", "Create album"]);
  });

  test("loading and failed offer only Not now", () => {
    const loading = draw({ count: 3, albums: "loading" });
    expect(loading.querySelector("[role=status]")?.textContent).toBe("Loading…");
    expect(buttons(loading)).toEqual(["Not now"]);
    const failed = draw({ count: 3, albums: "failed" });
    expect(failed.textContent).toContain("Your albums could not be read.");
    expect(buttons(failed)).toEqual(["Not now"]);
  });

  test("clicks call add, create and notNow; Not now is the dismiss button", () => {
    const host = draw({ count: 3, albums: [folder("x")] });
    host.querySelector<HTMLButtonElement>("li button")!.click();
    expect(on.add).toHaveBeenCalledWith("x");
    const none = draw({ count: 3, albums: [] });
    none.querySelector<HTMLButtonElement>(".ui-btn-primary")!.click();
    expect(on.create).toHaveBeenCalledTimes(1);
    const ghost = none.querySelector<HTMLButtonElement>("[data-dismiss]")!;
    ghost.click();
    expect(on.notNow).toHaveBeenCalledTimes(1);
  });
});

describe("the live sheet's actions", () => {
  const photo = {
    path: "/p/a.jpg",
    name: "a.jpg",
    original: "/o/a.jpg",
    thumb: "/t/a.jpg",
    takenAt: "2026-01-05",
    type: "image/jpeg",
    url: "u",
  };
  mocks.batches = [
    { id: "1", receivedAt: "", photos: [photo] },
    { id: "2", receivedAt: "", photos: [{ ...photo, path: "/p/b.jpg" }, photo] },
  ];

  test("a refused album starts nothing", () => {
    mocks.addableAlbum.mockReturnValue(null);
    addToAlbum("f1");
    expect(mocks.addPicked).not.toHaveBeenCalled();
    expect(mocks.addStarted).not.toHaveBeenCalled();
    expect(mocks.open).not.toHaveBeenCalled();
  });

  test("a taken add sends every photo of every batch, then opens the album", () => {
    mocks.addableAlbum.mockReturnValue("f1");
    mocks.addPicked.mockReturnValue(true);
    addToAlbum("f1");
    const [folderId, { sources, via }] = mocks.addPicked.mock.calls[0]!;
    expect(folderId).toBe("f1");
    expect(via).toBe("shared");
    expect(sources).toHaveLength(3);
    expect(sources[0]).toMatchObject({
      kind: "path",
      path: "/p/a.jpg",
      name: "a.jpg",
      original: "/o/a.jpg",
      thumb: "/t/a.jpg",
      takenAt: "2026-01-05",
    });
    expect(mocks.addStarted).toHaveBeenCalledWith("f1", 1);
    expect(mocks.open).toHaveBeenCalledWith("/albums/f1");
  });

  test("an Originals album takes the files the other app shared, once the person agreed", async () => {
    mocks.originals = true;
    mocks.addableAlbum.mockReturnValue("f1");
    mocks.agree.mockResolvedValue(true);
    const adding = addToAlbum("f1");
    expect(mocks.addPicked).not.toHaveBeenCalled();
    await adding;
    expect(mocks.agree).toHaveBeenCalledExactlyOnceWith("f1");
    const [, { sources, via }] = mocks.addPicked.mock.calls[0]!;
    expect(via).toBe("shared");
    expect(sources).toHaveLength(3);
    expect(sources[0]).toEqual({
      kind: "path",
      path: "/o/a.jpg",
      name: "a.jpg",
      thumb: "/t/a.jpg",
      takenAt: "2026-01-05",
      untouched: true,
    });
    expect(mocks.addStarted).toHaveBeenCalledWith("f1", 1);
  });

  test("a no to originals adds nothing, and the photos stay on the sheet", async () => {
    mocks.originals = true;
    mocks.addableAlbum.mockReturnValue("f1");
    mocks.agree.mockResolvedValue(false);
    await addToAlbum("f1");
    for (const started of [mocks.addPicked, mocks.addStarted, mocks.open, mocks.notNow]) {
      expect(started).not.toHaveBeenCalled();
    }
  });

  test("only a video goes into an Originals album without the question about originals", async () => {
    const { batches } = mocks;
    mocks.originals = true;
    mocks.videos = 1;
    mocks.batches = [{ id: "v", receivedAt: "2026-01-05", photos: [] }];
    mocks.addableAlbum.mockReturnValue("f1");
    mocks.addSharedVideos.mockResolvedValue(true);
    await addToAlbum("f1");
    mocks.batches = batches;
    expect(mocks.agree).not.toHaveBeenCalled();
    expect(mocks.addSharedVideos).toHaveBeenCalledExactlyOnceWith("f1", {
      batchIds: ["v"],
      count: 1,
    });
  });

  test("a new album takes the photos; a cancelled name adds nothing", async () => {
    mocks.addableAlbum.mockReturnValue("new-id");
    mocks.addPicked.mockReturnValue(true);
    mocks.startAlbum.mockResolvedValueOnce("new-id");
    await createAndAdd();
    const asked = expect.objectContaining({ mayHoldOriginals: true });
    expect(mocks.startAlbum).toHaveBeenCalledExactlyOnceWith(expect.any(String), asked);
    expect(mocks.addStarted).toHaveBeenCalledWith("new-id", 1);
    vi.clearAllMocks();
    mocks.startAlbum.mockResolvedValueOnce(null);
    await createAndAdd();
    expect(mocks.addPicked).not.toHaveBeenCalled();
  });
});
