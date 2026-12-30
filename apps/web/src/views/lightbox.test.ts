// @vitest-environment happy-dom
import { describe, it, expect, afterEach, beforeEach, vi } from "vite-plus/test";
import { folders, foldersActor } from "../machines/folders-machine";
import { render } from "lit-html";
import { openLightbox, closeLightbox, step, deleteFromLightbox, lightboxView } from "./lightbox";
import { confirmAction } from "./confirm";
import { toast } from "./toast";
import { lightboxActor, lightboxEvents } from "../machines/lightbox-machine";
import { galleryActor, gallery, galleryViewModel, photoKey } from "../machines/gallery-machine";
import { photoAdd, photoAddActor, wirePhotoAddToGallery } from "../machines/photo-add-machine";

wirePhotoAddToGallery(photoAddActor, galleryActor);
import { syncActor } from "../machines/sync-machine";
import { membersChanged, presenceClockActor } from "../machines/presence-clock-machine";
import { friendsActor } from "../machines/friends-machine";
import * as ownComputers from "../machines/own-computer/own-computers";
import type { Photo } from "@justus/core";
import { openDetails } from "./photo-holders";

const hoisted = vi.hoisted(() => ({
  gateway: { list: vi.fn(), add: vi.fn(), upload: vi.fn(), remove: vi.fn(), folders: vi.fn() },
}));
vi.mock("../gateway", () => ({ gateway: hoisted.gateway }));
vi.mock("./confirm", () => ({ confirmAction: vi.fn(async () => true) }));
const dismissToast = vi.hoisted(() => vi.fn());
vi.mock("./toast", () => ({ toast: vi.fn(() => dismissToast) }));
const zoom = vi.hoisted(() => ({ zoomed: false, reset: vi.fn() }));
vi.mock("../utils/page-zoom", () => ({
  isPageZoomed: () => zoom.zoomed,
  resetPageZoom: zoom.reset,
  watchPageZoom: () => {},
}));

function photo(id: string): Photo {
  return {
    id,
    url: `blob:${id}`,
    name: id,
    mime: "image/jpeg",
    size: 1,
    addedAt: 0,
    member: { key: "m", name: "M" },
  };
}

const setPhotos = (photos: Photo[]) =>
  vi.spyOn(galleryActor, "snapshot").mockReturnValue({
    context: { photos, heldRemoves: [] },
    path: [],
  } as never);

/** Ends the Undo window of the last delete toast: the album is told, unless Undo ran. */
const closeToast = async () => {
  vi.mocked(toast).mock.lastCall?.[1]?.onClose?.();
  // The album's answer must land before the next test loads the list.
  await vi.waitFor(() => expect(gallery.state()).not.toBe("removingPhoto"));
};

describe("lightbox navigation", () => {
  afterEach(() => {
    closeLightbox();
    vi.restoreAllMocks();
  });

  it("steps forward and wraps from the last photo back to the first", () => {
    const photos = [photo("a"), photo("b"), photo("c")];
    setPhotos(photos);
    openLightbox(photos[0]);
    step(1);
    expect(lightboxActor.snapshot().context.photo?.id).toBe("b");
    step(1);
    expect(lightboxActor.snapshot().context.photo?.id).toBe("c");
    step(1);
    expect(lightboxActor.snapshot().context.photo?.id).toBe("a");
  });

  it("steps backward and wraps from the first photo to the last", () => {
    const photos = [photo("a"), photo("b")];
    setPhotos(photos);
    openLightbox(photos[0]);
    step(-1);
    expect(lightboxActor.snapshot().context.photo?.id).toBe("b");
    step(-1);
    expect(lightboxActor.snapshot().context.photo?.id).toBe("a");
  });

  it("leaves the open photo unchanged when it is no longer in the gallery", () => {
    const photos = [photo("a"), photo("b")];
    setPhotos(photos);
    openLightbox(photo("ghost"));
    step(1);
    expect(lightboxActor.snapshot().context.photo?.id).toBe("ghost");
  });

  it("does nothing and throws nothing with no open photo", () => {
    setPhotos([photo("a")]);
    expect(() => step(1)).not.toThrow();
    expect(lightboxActor.snapshot().context.photo).toBeUndefined();
  });
  it("steps within the grid it was opened from, not every photo", () => {
    const all = [photo("a"), photo("b"), photo("c")];
    setPhotos(all);
    openLightbox(all[0], [all[0], all[2]]);
    step(1);
    expect(lightboxActor.snapshot().context.photo?.id).toBe("c");
  });

  it("close clears the photo", () => {
    openLightbox(photo("a"));
    closeLightbox();
    expect(lightboxActor.snapshot().context.photo).toBeUndefined();
  });
});

describe("lightbox follows the album", () => {
  const reload = async (photos: Photo[]) => {
    hoisted.gateway.list.mockResolvedValueOnce([null, { photos }]);
    gallery.load();
    await vi.waitFor(() => expect(galleryActor.snapshot().context.photos).toEqual(photos));
  };

  afterEach(() => {
    closeLightbox();
  });

  it("a photo deleted elsewhere closes the open view", async () => {
    const [a, b, c] = [photo("a"), photo("b"), photo("c")];
    await reload([a, b, c]);
    openLightbox(b, [a, b, c]);
    await reload([a, c]);
    await vi.waitFor(() => expect(lightboxActor.snapshot().context.photo).toBeUndefined());
  });

  it("opened from no grid, a swipe and the pictures beside it go through every photo, as the arrows do", async () => {
    const [a, b, c] = [photo("a"), photo("b"), photo("c")];
    await reload([a, b, c]);
    openLightbox(b);
    const host = document.body.appendChild(document.createElement("div"));
    render(lightboxView(), host);
    const slides = [...host.querySelectorAll<HTMLElement>("[data-slide]")];
    const places = slides.map((slide) => slide.dataset.slide);
    for (const [type, clientX] of [
      ["touchstart", 300],
      ["touchend", 60],
    ] as const) {
      const touches = [{ clientX, clientY: 0 }];
      const event = Object.assign(new Event(type, { bubbles: true }), {
        touches,
        changedTouches: touches,
      });
      host.querySelector("[data-viewer-stage]")?.dispatchEvent(event);
    }
    expect({
      places,
      open: lightboxActor.snapshot().context.photo?.id,
    }).toEqual({ places: ["-1", "0", "1"], open: "c" });
    host.remove();
  });

  it("after a delete elsewhere, stepping skips the deleted photo", async () => {
    const [a, b, c] = [photo("a"), photo("b"), photo("c")];
    await reload([a, b, c]);
    openLightbox(a, [a, b, c]);
    await reload([a, c]);
    step(1);
    expect(lightboxActor.snapshot().context.photo?.id).toBe("c");
  });
});

describe("Delete", () => {
  const reload = async (photos: Photo[]) => {
    hoisted.gateway.list.mockResolvedValueOnce([null, { photos }]);
    gallery.load();
    await vi.waitFor(() => expect(galleryActor.snapshot().context.photos).toEqual(photos));
  };
  const [a, b] = [photo("a"), photo("b")];

  afterEach(() => {
    closeLightbox();
    vi.clearAllMocks();
    vi.mocked(confirmAction).mockResolvedValue(true);
  });

  it("asks once, in one sentence for everyone", async () => {
    await reload([a, b]);
    hoisted.gateway.remove.mockResolvedValue([null, undefined]);
    for (const p of [
      { ...a, mine: true },
      { ...b, mine: false },
    ]) {
      await deleteFromLightbox(p);
      await closeToast();
      await vi.waitFor(() =>
        expect(galleryActor.snapshot().context.photos.map((x) => x.id)).not.toContain(p.id),
      );
      await reload([a, b]);
    }
    expect(confirmAction).toHaveBeenCalledTimes(2);
    expect(confirmAction).toHaveBeenCalledWith({
      title: "Delete “a”?",
      detail: "It will be deleted for everyone. Copies saved outside Justus stay.",
      confirmLabel: "Delete",
      tone: "danger",
    });
    expect(confirmAction).toHaveBeenCalledWith({
      title: "Delete “b”?",
      detail: "It will be deleted for everyone. Copies saved outside Justus stay.",
      confirmLabel: "Delete",
      tone: "danger",
    });
  });

  it("says that the person's own computer can keep what they added, and only then", async () => {
    const hasComputers = vi.spyOn(ownComputers, "hasOwnComputers").mockReturnValue(true);
    vi.mocked(confirmAction).mockResolvedValue(false);
    const [mine, theirs] = [
      { ...a, mine: true },
      { ...a, mine: false },
    ];
    const video = { ...mine, mime: "video/mp4", video: { durationMs: 1 } } as unknown as Photo;
    for (const each of [mine, video, theirs]) await deleteFromLightbox(each);
    hasComputers.mockReturnValue(false);
    await deleteFromLightbox(mine);
    vi.mocked(confirmAction).mockResolvedValue(true);
    hasComputers.mockRestore();
    const details = vi.mocked(confirmAction).mock.calls.map(([{ detail }]) => String(detail));
    const kept =
      "Your computer may keep a copy for 30 days or longer. Copies saved outside Justus stay.";
    expect(details.map((detail) => detail.endsWith(kept))).toEqual([true, true, false, false]);
  });

  it("says it goes for everyone, without a line per phone", async () => {
    await reload([a, b]);
    hoisted.gateway.remove.mockResolvedValue([null, undefined]);
    const holders = {
      kind: "inAlbum" as const,
      here: true,
      previewHere: false,
      others: [{ key: "n", name: "Nils", connected: true }],
      quiet: [],
      unsure: [],
      waiting: [],
      previews: [],
      former: [],
      left: [],
    };
    await deleteFromLightbox({ ...a, holders });
    await closeToast();
    expect(confirmAction).toHaveBeenCalledWith(
      expect.objectContaining({
        detail: "It will be deleted for everyone. Copies saved outside Justus stay.",
      }),
    );
  });

  it("closes at once; the album is told only when the Undo window closes", async () => {
    await reload([a, b]);
    openLightbox(b, [a, b]);
    hoisted.gateway.remove.mockResolvedValue([null, undefined]);
    await deleteFromLightbox(b);
    await vi.waitFor(() => expect(lightboxActor.snapshot().context.photo).toBeUndefined());
    expect(hoisted.gateway.remove).not.toHaveBeenCalled();
    await closeToast();
    await vi.waitFor(() => expect(hoisted.gateway.remove).toHaveBeenCalledWith("b", undefined));
    await vi.waitFor(() => expect(lightboxActor.snapshot().context.photo).toBeUndefined());
    expect(toast).toHaveBeenCalledTimes(1);
    expect(toast).toHaveBeenCalledWith("Deleted “b”.", expect.anything());
  });

  it("Undo brings the photo back and the album is never asked to delete it", async () => {
    await reload([a, b]);
    hoisted.gateway.remove.mockResolvedValue([null, undefined]);
    await deleteFromLightbox(b);
    expect(galleryViewModel(galleryActor.snapshot(), null).photos.map((p) => p.id)).toEqual(["a"]);
    vi.mocked(toast).mock.lastCall?.[1]?.action?.run();
    expect(galleryViewModel(galleryActor.snapshot(), null).photos.map((p) => p.id)).toEqual([
      "a",
      "b",
    ]);
    await closeToast();
    await new Promise((r) => setTimeout(r, 20));
    expect(hoisted.gateway.remove).not.toHaveBeenCalled();
    expect(galleryActor.snapshot().context.photos.map((p) => p.id)).toEqual(["a", "b"]);
  });

  it("an undone toast that closes late does not send the photo's next delete", async () => {
    await reload([a, b]);
    await deleteFromLightbox(b);
    const first = vi.mocked(toast).mock.lastCall?.[1];
    first?.action?.run();
    await deleteFromLightbox(b);
    first?.onClose?.();
    await new Promise((r) => setTimeout(r, 20));
    expect(hoisted.gateway.remove).not.toHaveBeenCalled();
    // The second delete is still held, and a reload keeps what is held.
    vi.mocked(toast).mock.lastCall?.[1]?.action?.run();
  });

  it("a photo that Undo brought back can be deleted again, also after a reload, and that delete is sent", async () => {
    await reload([a, b]);
    hoisted.gateway.remove.mockResolvedValue([null, undefined]);
    await deleteFromLightbox(b);
    vi.mocked(toast).mock.lastCall?.[1]?.action?.run();
    await reload([a, b]);
    await deleteFromLightbox(b);
    expect(galleryViewModel(galleryActor.snapshot(), null).photos.map((p) => p.id)).toEqual(["a"]);
    await closeToast();
    await vi.waitFor(() => expect(hoisted.gateway.remove.mock.calls).toEqual([["b", undefined]]));
  });

  it("while a photo is being removed, the ⋮ menu's Delete reads Deleting and is disabled; after, Delete again", async () => {
    const [x, y] = [a, b].map((p) => ({ ...p, folderId: "f1", mine: true }));
    hoisted.gateway.folders.mockResolvedValueOnce([
      null,
      { folders: [{ id: "f1", name: "Album", role: "creator" }], asks: [], offers: [] },
    ]);
    folders.refresh();
    await foldersActor.settled();
    await reload([x, y]);
    let finish: (answer: unknown) => void = () => {};
    hoisted.gateway.remove.mockReturnValueOnce(new Promise((resolve) => (finish = resolve)));
    await deleteFromLightbox(x);
    vi.mocked(toast).mock.lastCall?.[1]?.onClose?.();
    await vi.waitFor(() => expect(gallery.state()).toBe("removingPhoto"));
    openLightbox(y, [y]);
    const host = document.createElement("div");
    document.body.append(host);
    render(lightboxView(), host);
    function deleteEntry() {
      return host.querySelector<HTMLElement>("wa-dropdown-item[value=delete]");
    }
    expect([deleteEntry()?.textContent?.trim(), deleteEntry()?.hasAttribute("disabled")]).toEqual([
      "Deleting…",
      true,
    ]);
    finish([null, undefined]);
    await vi.waitFor(() => expect(gallery.state()).not.toBe("removingPhoto"));
    await vi.waitFor(() =>
      expect([deleteEntry()?.textContent?.trim(), deleteEntry()?.hasAttribute("disabled")]).toEqual(
        ["Delete", false],
      ),
    );
    closeLightbox();
    render(null, host);
    host.remove();
  });

  describe("a deleted photo picked again", () => {
    const pickAgain = (id: string) => {
      hoisted.gateway.add.mockResolvedValueOnce([null, photo(id)]);
      photoAdd.addMany(
        [{ kind: "path", path: `/${id}.jpg`, name: `${id}.jpg` }],
        undefined,
        "library",
      );
    };
    const shown = () =>
      galleryViewModel(galleryActor.snapshot(), null).photos.map((shownPhoto) => shownPhoto.id);

    it("shows again, its Undo bar goes, and only the other delete is sent", async () => {
      await reload([a, b]);
      hoisted.gateway.remove.mockResolvedValue([null, undefined]);
      await deleteFromLightbox(a);
      const closeA = vi.mocked(toast).mock.lastCall?.[1]?.onClose;
      await deleteFromLightbox(b);
      dismissToast.mockClear();
      pickAgain("a");
      await vi.waitFor(() => expect(shown()).toEqual(["a"]));
      expect(dismissToast).toHaveBeenCalledTimes(1);
      closeA?.();
      await closeToast();
      expect(hoisted.gateway.remove.mock.calls).toEqual([["b", undefined]]);
      expect(shown()).toEqual(["a"]);
    });

    it("can be deleted again, also after a reload, and that delete is sent", async () => {
      await reload([a, b]);
      hoisted.gateway.remove.mockResolvedValue([null, undefined]);
      await deleteFromLightbox(b);
      pickAgain("b");
      await vi.waitFor(() => expect(shown()).toContain("b"));
      await reload([a, b]);
      await deleteFromLightbox(b);
      expect(shown()).toEqual(["a"]);
      await closeToast();
      await vi.waitFor(() => expect(hoisted.gateway.remove.mock.calls).toEqual([["b", undefined]]));
    });

    it("windows that close while photos are added send each delete at once, one after the other; a photo picked again is not sent", async () => {
      await reload([a, b]);
      hoisted.gateway.add.mockReturnValueOnce(new Promise(() => {}));
      let finishA!: (r: [null, undefined]) => void;
      hoisted.gateway.remove
        .mockReturnValueOnce(new Promise((r) => (finishA = r)))
        .mockResolvedValue([null, undefined]);
      photoAdd.addMany([{ kind: "path", path: "/c.jpg", name: "c.jpg" }], undefined, "library");
      await deleteFromLightbox(a);
      const closeA = vi.mocked(toast).mock.lastCall?.[1]?.onClose;
      closeA?.();
      await vi.waitFor(() => expect(hoisted.gateway.remove).toHaveBeenCalledWith("a", undefined));
      await deleteFromLightbox(b);
      const closeB = vi.mocked(toast).mock.lastCall?.[1]?.onClose;
      gallery.photoAdded({ id: b.id, folderId: b.folderId }, b);
      closeB?.();
      await new Promise((r) => setTimeout(r, 20));
      expect(hoisted.gateway.remove.mock.calls).toEqual([["a", undefined]]);
      finishA([null, undefined]);
      await vi.waitFor(() => expect(gallery.state()).not.toBe("removingPhoto"));
      await new Promise((r) => setTimeout(r, 50));
      expect(hoisted.gateway.remove.mock.calls).toEqual([["a", undefined]]);
    });
  });

  it("a window that closes during another delete waits for it, then sends its own", async () => {
    await reload([a, b]);
    let finishA!: (r: [null, undefined]) => void;
    hoisted.gateway.remove
      .mockReturnValueOnce(new Promise((r) => (finishA = r)))
      .mockResolvedValue([null, undefined]);
    await deleteFromLightbox(a);
    const closeA = vi.mocked(toast).mock.lastCall?.[1]?.onClose;
    await deleteFromLightbox(b);
    const closeB = vi.mocked(toast).mock.lastCall?.[1]?.onClose;
    closeA?.();
    await vi.waitFor(() => expect(hoisted.gateway.remove).toHaveBeenCalledWith("a", undefined));
    closeB?.();
    finishA([null, undefined]);
    await vi.waitFor(() => expect(hoisted.gateway.remove).toHaveBeenCalledWith("b", undefined));
    await vi.waitFor(() => expect(gallery.state()).not.toBe("removingPhoto"));
    expect(galleryViewModel(galleryActor.snapshot(), null).photos).toEqual([]);
  });

  it("a toast that reports its close twice sends the delete once", async () => {
    await reload([a, b]);
    let finishB!: (r: [null, undefined]) => void;
    hoisted.gateway.remove.mockReturnValueOnce(new Promise((r) => (finishB = r)));
    await deleteFromLightbox(b);
    const onClose = vi.mocked(toast).mock.lastCall?.[1]?.onClose;
    onClose?.();
    onClose?.();
    await vi.waitFor(() => expect(hoisted.gateway.remove).toHaveBeenCalledWith("b", undefined));
    finishB([null, undefined]);
    await vi.waitFor(() => expect(gallery.state()).not.toBe("removingPhoto"));
    expect(hoisted.gateway.remove).toHaveBeenCalledTimes(1);
  });

  it("a same-photo toast that closes again while its delete is in flight sends one failure toast", async () => {
    await reload([a, b]);
    let failA!: (r: [Error, undefined]) => void;
    hoisted.gateway.remove.mockReturnValueOnce(new Promise((r) => (failA = r)));
    await deleteFromLightbox(a);
    const closeA = vi.mocked(toast).mock.lastCall?.[1]?.onClose;
    closeA?.();
    await vi.waitFor(() => expect(hoisted.gateway.remove).toHaveBeenCalledWith("a", undefined));
    closeA?.();
    failA([new Error("nope"), undefined]);
    await vi.waitFor(() => expect(toast).toHaveBeenCalledWith("Couldn't delete “a”. Try again."));
    await vi.waitFor(() => expect(gallery.state()).not.toBe("removingPhoto"));
    const failures = vi
      .mocked(toast)
      .mock.calls.filter(([msg]) => msg === "Couldn't delete “a”. Try again.");
    expect(failures).toHaveLength(1);
    expect(hoisted.gateway.remove).toHaveBeenCalledTimes(1);
  });

  it("two toasts for one photo that both close before its outcome make one failure toast", async () => {
    await reload([a, b]);
    let failA!: (r: [Error, undefined]) => void;
    hoisted.gateway.remove.mockReturnValueOnce(new Promise((r) => (failA = r)));
    await deleteFromLightbox(a);
    const closeFirst = vi.mocked(toast).mock.lastCall?.[1]?.onClose;
    await deleteFromLightbox(a);
    const closeSecond = vi.mocked(toast).mock.lastCall?.[1]?.onClose;
    closeFirst?.();
    await vi.waitFor(() => expect(hoisted.gateway.remove).toHaveBeenCalledWith("a", undefined));
    closeSecond?.();
    failA([new Error("nope"), undefined]);
    await vi.waitFor(() => expect(toast).toHaveBeenCalledWith("Couldn't delete “a”. Try again."));
    await vi.waitFor(() => expect(gallery.state()).not.toBe("removingPhoto"));
    const failures = vi
      .mocked(toast)
      .mock.calls.filter(([msg]) => msg === "Couldn't delete “a”. Try again.");
    expect(failures).toHaveLength(1);
  });

  it("a later delete's window does not cancel an earlier delete's failure toast", async () => {
    await reload([a, b]);
    let failA!: (r: [Error, null]) => void;
    hoisted.gateway.remove
      .mockReturnValueOnce(new Promise((r) => (failA = r)))
      .mockResolvedValue([null, undefined]);
    await deleteFromLightbox(a);
    const closeA = vi.mocked(toast).mock.lastCall?.[1]?.onClose;
    await deleteFromLightbox(b);
    const closeB = vi.mocked(toast).mock.lastCall?.[1]?.onClose;
    closeA?.();
    await vi.waitFor(() => expect(hoisted.gateway.remove).toHaveBeenCalledWith("a", undefined));
    closeB?.();
    failA([new Error("nope"), null]);
    await vi.waitFor(() => expect(toast).toHaveBeenCalledWith("Couldn't delete “a”. Try again."));
    await vi.waitFor(() => expect(hoisted.gateway.remove).toHaveBeenCalledWith("b", undefined));
    await vi.waitFor(() => expect(gallery.state()).not.toBe("removingPhoto"));
    expect(galleryViewModel(galleryActor.snapshot(), null).photos.map((p) => p.id)).toEqual(["a"]);
  });

  const entry = (name: string, extra: object = {}) => ({
    key: name,
    name,
    connected: true,
    ...extra,
  });
  const holdersOf = (others: object[]) => ({
    kind: "inAlbum" as const,
    here: true,
    previewHere: false,
    others: others as never[],
    quiet: [],
    unsure: [],
    waiting: [],
    previews: [],
    former: [],
    left: [],
  });
  const seeAlbum = (id: string) =>
    vi.spyOn(syncActor, "snapshot").mockReturnValue({
      context: { status: { folder: { id }, members: [] } },
    } as never);

  it("names who sees it's gone later", async () => {
    await reload([a, b]);
    hoisted.gateway.remove.mockResolvedValue([null, undefined]);
    await deleteFromLightbox({
      ...b,
      folderId: "f1",
      holders: holdersOf([
        entry("Ben"),
        entry("Cara", { connected: false, lastSeenAt: Date.now() - 60_000 }),
      ]),
    });
    await closeToast();
    await vi.waitFor(() => expect(toast).toHaveBeenCalledTimes(1));
    expect(toast).toHaveBeenCalledWith(
      "Deleted “b”. Cara will see it's gone when connected.",
      expect.anything(),
    );
  });

  it.each([
    [10_000, "Deleted “b”."],
    [60_000, "Deleted “b”. Cara will see it's gone when connected."],
  ])("a friend lost %i ms ago follows the 30 s rule in the delete toast", async (ago, text) => {
    await reload([a, b]);
    hoisted.gateway.remove.mockResolvedValue([null, undefined]);
    await deleteFromLightbox({
      ...b,
      folderId: "f1",
      holders: holdersOf([entry("Cara", { connected: false, lastSeenAt: Date.now() - ago })]),
    });
    await closeToast();
    await vi.waitFor(() => expect(toast).toHaveBeenCalledTimes(1));
    expect(toast).toHaveBeenCalledWith(text, expect.anything());
  });

  it("uses the saved friend name for a member", async () => {
    await reload([a, b]);
    vi.spyOn(friendsActor, "snapshot").mockReturnValue({
      context: { friends: { "id-ben": "Benny" } },
    } as never);
    hoisted.gateway.remove.mockResolvedValue([null, undefined]);
    await deleteFromLightbox({
      ...b,
      folderId: "f1",
      holders: holdersOf([
        entry("Ben", { identity: "id-ben", connected: false, lastSeenAt: Date.now() - 60_000 }),
      ]),
    });
    await closeToast();
    await vi.waitFor(() => expect(toast).toHaveBeenCalledTimes(1));
    expect(toast).toHaveBeenCalledWith(
      "Deleted “b”. Benny will see it's gone when connected.",
      expect.anything(),
    );
    vi.mocked(friendsActor.snapshot).mockRestore();
  });

  it("a photo outside the open album gets the same toast as inside it", async () => {
    const holders = holdersOf([
      entry("Cara", { connected: false, lastSeenAt: Date.now() - 60_000 }),
    ]);
    const toasts: string[] = [];
    for (const open of ["f1", "f2"]) {
      await reload([a, b]);
      seeAlbum(open);
      hoisted.gateway.remove.mockResolvedValue([null, undefined]);
      await deleteFromLightbox({ ...b, folderId: "f2", holders });
      await closeToast();
      await vi.waitFor(() => expect(toast).toHaveBeenCalledTimes(toasts.length + 1));
      toasts.push(vi.mocked(toast).mock.calls[toasts.length][0] as string);
      vi.mocked(syncActor.snapshot).mockRestore();
    }
    expect(toasts[1]).toBe(toasts[0]);
    expect(toasts[0]).toContain("Cara will see it's gone when connected.");
  });

  it("names a holder who went off while the confirm was open", async () => {
    const before = { ...b, folderId: "f1", holders: holdersOf([entry("Cara")]) };
    await reload([a, before]);
    const after = {
      ...before,
      holders: holdersOf([entry("Cara", { connected: false, lastSeenAt: Date.now() - 60_000 })]),
    };
    vi.mocked(confirmAction).mockImplementationOnce(async () => {
      await reload([a, after]);
      return true;
    });
    hoisted.gateway.remove.mockResolvedValue([null, undefined]);
    await deleteFromLightbox(before);
    await closeToast();
    await vi.waitFor(() => expect(toast).toHaveBeenCalledTimes(1));
    expect(toast).toHaveBeenCalledWith(
      "Deleted “b”. Cara will see it's gone when connected.",
      expect.anything(),
    );
  });

  it("a photo that was already gone leaves the list without a message", async () => {
    await reload([a, b]);
    hoisted.gateway.remove.mockResolvedValue([
      { code: "justus.photos/not-found", message: "gone" },
      null,
    ]);
    await deleteFromLightbox(b);
    await closeToast();
    await vi.waitFor(() => expect(galleryActor.snapshot().context.photos).toEqual([a]));
    // Only the Undo toast: the album had nothing to say about a photo already gone.
    expect(toast).toHaveBeenCalledTimes(1);
  });

  it("a failed delete shows the photo again and says so", async () => {
    await reload([a, b]);
    hoisted.gateway.remove.mockResolvedValue([new Error("nope"), null]);
    await deleteFromLightbox(b);
    await closeToast();
    await vi.waitFor(() => expect(toast).toHaveBeenCalledTimes(2));
    expect(toast).toHaveBeenLastCalledWith("Couldn't delete “b”. Try again.");
    expect(galleryViewModel(galleryActor.snapshot(), null).photos.map((p) => p.id)).toEqual([
      "a",
      "b",
    ]);
  });

  it("Keep does nothing", async () => {
    await reload([a, b]);
    vi.mocked(confirmAction).mockResolvedValue(false);
    await deleteFromLightbox(b);
    await closeToast();
    expect(hoisted.gateway.remove).not.toHaveBeenCalled();
  });
});

describe("the photo card", () => {
  afterEach(() => {
    closeLightbox();
    vi.restoreAllMocks();
  });

  it("shows the photo, not its file name, and keeps the name as alt text", () => {
    const p = { ...photo("holiday-001.jpg"), url: "blob:x" };
    setPhotos([p]);
    openLightbox(p);
    const host = document.createElement("div");
    render(lightboxView(), host);
    expect(host.querySelector("img")?.getAttribute("alt")).toBe("holiday-001.jpg");
    expect(host.textContent).not.toContain("holiday-001.jpg");
    render(null, host);
  });

  it("draws its More options as the round icon button", async () => {
    const p = { ...photo("a"), folderId: "f", mine: true };
    vi.spyOn(galleryActor, "snapshot").mockReturnValue({
      context: { photos: [p], heldRemoves: [] },
      path: [],
    } as never);
    hoisted.gateway.folders.mockResolvedValue([
      null,
      { folders: [{ id: "f", name: "F", role: "creator" }], activeFolderId: null },
    ]);
    folders.refresh();
    await vi.waitFor(() => expect(folders.state()).toBe("showingAlbums"));
    openLightbox(p);
    const host = document.createElement("div");
    render(lightboxView(), host);
    expect(host.querySelector("[aria-label='More options']")?.className).toBe("ui-icon-btn");
    render(null, host);
  });
});

describe("the line reads the photo, not the open album", () => {
  afterEach(() => {
    closeLightbox();
    vi.restoreAllMocks();
  });

  const p = {
    ...photo("a"),
    folderId: "trip",
    holders: {
      kind: "inAlbum" as const,
      here: true,
      previewHere: false,
      others: [],
      quiet: [],
      unsure: [],
      waiting: [{ key: "Ben", name: "Ben", connected: false, lastSeenAt: Date.now() - 60_000 }],
      previews: [],
      former: [],
      left: [],
    },
  };
  const statusFor = (id: string | null) =>
    ({
      context: {
        status:
          id === null
            ? null
            : {
                folder: { id },
                members: [{ key: "Ada", name: "Ada", admin: true, connected: true }],
              },
      },
    }) as never;

  it.each([["summer"], ["trip"], [null]])("reads the same with the open album %s", (open) => {
    setPhotos([p]);
    vi.spyOn(syncActor, "snapshot").mockReturnValue(statusFor(open));
    openLightbox(p);
    openDetails();
    const host = document.createElement("div");
    render(lightboxView(), host);
    const rows = [...host.querySelectorAll("li")].map((row) => row.textContent);
    expect(rows).toEqual([
      expect.stringContaining("You"),
      expect.stringMatching(/Ben\s+Not connected/),
    ]);
    render(null, host);
  });
});

describe("a removed phone's details", () => {
  afterEach(() => {
    closeLightbox();
    vi.restoreAllMocks();
  });

  const removed = {
    ...photo("a"),
    folderId: "summer",
    mine: true,
    holders: { kind: "removed" as const, here: true },
  };
  interface SheetOptions {
    open?: string;
  }
  function openSheet(options: SheetOptions) {
    const { open } = options;
    setPhotos([removed]);
    vi.spyOn(syncActor, "snapshot").mockReturnValue({
      context: {
        status: open && {
          name: "Ben",
          folder: { id: open },
          members: [{ key: "k", name: open === "summer" ? "Ada" : "Dee", admin: true }],
        },
      },
    } as never);
    vi.spyOn(foldersActor, "snapshot").mockReturnValue({
      context: {
        folders: [
          { id: "winter", name: "Winter" },
          { id: "summer", name: "Summer" },
        ],
      },
      path: [],
    } as never);
    openLightbox(removed);
    lightboxActor.send(lightboxEvents.detailsOpened.create());
    const host = document.createElement("div");
    render(lightboxView(), host);
    return host;
  }
  function yourInitials(host: Element) {
    return host.querySelector('dialog[aria-label="Details"] li span')?.textContent?.trim();
  }

  it("draws your badge from your name, or from You before any status", () => {
    expect(yourInitials(openSheet({ open: "summer" }))).toBe("BE");
    closeLightbox();
    expect(yourInitials(openSheet({}))).toBe("YO");
  });
});

describe("tapping the photo", () => {
  afterEach(() => {
    closeLightbox();
    document.body.innerHTML = "";
    vi.restoreAllMocks();
  });

  const mount = () => {
    const photos = [photo("a"), photo("b")];
    setPhotos(photos);
    openLightbox(photos[0]);
    const el = document.createElement("div");
    document.body.append(el);
    render(lightboxView(), el);
    return el;
  };
  const controls = (el: Element) =>
    el.querySelector("[data-controls]")?.getAttribute("data-controls");
  const tapPhoto = (el: Element) =>
    (el.querySelector('[data-part="photo"]') as HTMLElement).click();

  it("hides the controls and shows them again, keeping the photo open", () => {
    const el = mount();
    expect(controls(el)).toBe("shown");
    tapPhoto(el);
    expect(controls(el)).toBe("hidden");
    expect(lightboxActor.snapshot().context.photo?.id).toBe("a");
    tapPhoto(el);
    expect(controls(el)).toBe("shown");
  });

  it("ignores a tap on the info bar", () => {
    const el = mount();
    (el.querySelector('[data-part="info"]') as HTMLElement).click();
    expect(controls(el)).toBe("shown");
  });

  it("ignores a tap that only closes the menu", () => {
    const el = mount();
    const menu = document.createElement("wa-dropdown");
    menu.setAttribute("open", "");
    document.body.append(menu);
    el.firstElementChild?.dispatchEvent(new Event("pointerdown", { bubbles: true }));
    menu.remove();
    tapPhoto(el);
    expect(controls(el)).toBe("shown");
    el.firstElementChild?.dispatchEvent(new Event("pointerdown", { bubbles: true }));
    tapPhoto(el);
    expect(controls(el)).toBe("hidden");
  });

  it("keeps the controls hidden while stepping with the keys", () => {
    const el = mount();
    tapPhoto(el);
    document.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight" }));
    expect(lightboxActor.snapshot().context.photo?.id).toBe("b");
    expect(controls(el)).toBe("hidden");
  });

  // Last: a swipe suppresses taps for 350 ms, module-wide.
  it("ignores the click that follows a swipe", () => {
    const el = mount();
    const root = el.firstElementChild as Element;
    const touch = (type: string, x: number) => {
      const e = new Event(type, { bubbles: true });
      const list = [{ clientX: x, clientY: 0 }];
      Object.assign(e, { touches: list, changedTouches: list });
      root.dispatchEvent(e);
    };
    touch("touchstart", 300);
    touch("touchend", 100);
    tapPhoto(el);
    expect(controls(el)).toBe("shown");
  });
});

describe("pinch zoom of the page", () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    zoom.zoomed = false;
    zoom.reset.mockClear();
    const photos = [photo("a"), photo("b")];
    setPhotos(photos);
    openLightbox(photos[0], photos);
    const el = document.createElement("div");
    document.body.append(el);
    render(lightboxView(), el);
  });

  afterEach(() => {
    closeLightbox();
    document.body.innerHTML = "";
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  const root = () => document.querySelector("[data-lightbox]") as HTMLElement;
  const controls = () => root().closest("div")?.querySelector("[data-controls]");
  const touchesAt = (xs: number[], ys: number[] = xs.map(() => 0)) =>
    xs.map((clientX, i) => ({ clientX, clientY: ys[i] }));
  // Each gesture happens later than the 350 ms click suppression of the one before.
  function dispatchTouch(type: "touchstart" | "touchend", touches: object[], changed: object[]) {
    vi.setSystemTime(Date.now() + 1000);
    const event = new Event(type, { bubbles: true });
    Object.assign(event, { touches, changedTouches: changed });
    root().dispatchEvent(event);
  }
  function swipe(fromX: number, toX: number, fromY = 0, toY = 0) {
    dispatchTouch("touchstart", touchesAt([fromX], [fromY]), []);
    dispatchTouch("touchend", [], touchesAt([toX], [toY]));
  }
  function pinch(endX: number, endY = 0) {
    dispatchTouch("touchstart", touchesAt([200, 260]), []);
    dispatchTouch("touchend", touchesAt([endX]), touchesAt([endX], [endY]));
  }
  const tapPhoto = () => (root().querySelector('[data-part="photo"]') as HTMLElement).click();

  it("an ordinary swipe still steps to the next photo", () => {
    swipe(300, 100);
    expect(lightboxActor.snapshot().context.photo?.id).toBe("b");
  });

  it("a two-finger gesture does not step, close or toggle the controls", () => {
    expect(controls()?.getAttribute("data-controls")).toBe("shown");
    pinch(100);
    expect(lightboxActor.snapshot().context.photo?.id).toBe("a");
    pinch(200, 300);
    expect(lightboxActor.snapshot().context.photo?.id).toBe("a");
    tapPhoto();
    expect(controls()?.getAttribute("data-controls")).toBe("shown");
  });

  it("a swipe while the page is zoomed neither steps nor closes", () => {
    zoom.zoomed = true;
    swipe(300, 100);
    expect(lightboxActor.snapshot().context.photo?.id).toBe("a");
    swipe(100, 100, 0, 300);
    expect(lightboxActor.snapshot().context.photo?.id).toBe("a");
  });

  it("closing while the page is zoomed resets the page zoom", () => {
    zoom.zoomed = true;
    closeLightbox();
    expect(zoom.reset).toHaveBeenCalled();
  });
});

describe("the viewer's buttons", () => {
  afterEach(() => {
    closeLightbox();
    document.body.innerHTML = "";
  });

  const mount = () => {
    const photos = [photo("a"), photo("b"), photo("c")];
    setPhotos(photos);
    openLightbox(photos[0]);
    const el = document.createElement("div");
    document.body.append(el);
    render(lightboxView(), el);
    return el;
  };
  const press = (el: Element, label: string) =>
    (el.querySelector(`button[aria-label="${label}"]`) as HTMLElement).click();

  it("Close closes the photo", () => {
    const el = mount();
    press(el, "Close");
    expect(lightboxActor.snapshot().context.photo).toBeUndefined();
  });

  it("Next steps forward and Previous steps back", () => {
    const el = mount();
    press(el, "Next");
    expect(lightboxActor.snapshot().context.photo?.id).toBe("b");
    press(el, "Previous");
    press(el, "Previous");
    expect(lightboxActor.snapshot().context.photo?.id).toBe("c");
  });
});

describe("the photo grows and shrinks", () => {
  type Doc = { startViewTransition?: unknown };
  afterEach(() => {
    closeLightbox();
    delete (document as Doc).startViewTransition;
    document.body.replaceChildren();
    vi.restoreAllMocks();
  });

  it("renders the viewer inside the open update and removes it inside the close update", () => {
    window.matchMedia = (() => ({ matches: false })) as never;
    const host = document.createElement("div");
    document.body.append(host);
    render(lightboxView(), host);
    const figure = document.createElement("figure");
    figure.dataset.photoTile = "/a";
    document.body.append(figure);
    const seen: boolean[] = [];
    const afterUpdate: (string | null)[] = [];
    let closing = false;
    (document as Doc).startViewTransition = (cb: () => void) => {
      cb();
      seen.push(
        closing
          ? host.querySelector("[data-lightbox]") === null
          : host.querySelector("[data-lightbox] [data-part=photo]") !== null,
      );
      if (closing) afterUpdate.push(figure.getAttribute("data-vt"));
      return { ready: Promise.resolve(), finished: Promise.resolve() };
    };
    openLightbox(photo("a"));
    expect(seen).toEqual([true]);
    closing = true;
    closeLightbox();
    expect(seen).toEqual([true, true]);
    expect(afterUpdate).toEqual(["photo"]);
    render(null, host);
  });

  it("draws the grid's thumbnail under the photo, and nothing when there is none", () => {
    const host = document.createElement("div");
    render(lightboxView(), host);
    openLightbox({ ...photo("a"), thumbUrl: "blob:t" });
    expect(host.querySelector("[data-part=placeholder]")?.getAttribute("src")).toBe("blob:t");
    closeLightbox();
    openLightbox(photo("b"));
    expect(host.querySelector("[data-part=placeholder]")).toBeNull();
    render(null, host);
  });
});

describe("the line ages with the presence clock", () => {
  afterEach(() => {
    presenceClockActor.send(membersChanged.create({ someoneNotConnected: false }));
    closeLightbox();
    vi.restoreAllMocks();
  });

  it("reads on its way inside 30 s of Ben's last contact, and not connected once the clock passes 30 s", () => {
    const t0 = 5_000_000;
    const now = vi.spyOn(Date, "now").mockReturnValue(t0);
    const p = {
      ...photo("a"),
      holders: {
        kind: "inAlbum" as const,
        here: true,
        previewHere: false,
        others: [],
        quiet: [],
        unsure: [],
        waiting: [{ key: "Ben", name: "Ben", connected: false, lastSeenAt: t0 - 10_000 }],
        previews: [],
        former: [],
        left: [],
      },
    };
    setPhotos([p]);
    presenceClockActor.send(membersChanged.create({ someoneNotConnected: true }));
    openLightbox(p);
    openDetails();
    const host = document.createElement("div");
    render(lightboxView(), host);
    const line = () => host.querySelector("li .text-xs")?.textContent;
    expect(line()).toBe("On its way");
    now.mockReturnValue(t0 + 25_000);
    presenceClockActor.send(membersChanged.create({ someoneNotConnected: true }));
    expect(line()).toBe("Not connected");
    render(null, host);
  });
});

describe("the viewer is a dialog", () => {
  afterEach(() => {
    closeLightbox();
    vi.restoreAllMocks();
    document.body.replaceChildren();
  });

  function open(photos: Photo[]) {
    setPhotos(photos);
    const host = document.createElement("div");
    document.body.append(host);
    render(lightboxView(), host);
    openLightbox(photos[0]);
    return host;
  }

  it("is named after the photo and is not modal", () => {
    const host = open([photo("a.png")]);
    const viewer = host.querySelector("[data-lightbox]");
    expect(viewer?.getAttribute("role")).toBe("dialog");
    expect(viewer?.getAttribute("aria-label")).toBe("a.png");
    expect(viewer?.hasAttribute("aria-modal")).toBe(false);
  });

  it("puts focus on Close, and a step keeps focus and renames the dialog", async () => {
    const host = open([photo("a"), photo("b")]);
    await Promise.resolve();
    const close = host.querySelector<HTMLElement>("[data-lightbox] [data-part='top'] button");
    expect(close).not.toBeNull();
    expect(document.activeElement).toBe(close);
    step(1);
    expect(document.activeElement).toBe(close);
    expect(host.querySelector("[data-lightbox]")?.getAttribute("aria-label")).toBe("b");
  });

  it("returns focus to the photo's tile on close, and does nothing without one", async () => {
    open([photo("a")]);
    const tile = document.createElement("figure");
    tile.tabIndex = 0;
    tile.dataset.photoTile = photoKey(photo("a"));
    document.body.append(tile);
    await Promise.resolve();
    lightboxActor.send(lightboxEvents.closed.create());
    await Promise.resolve();
    expect(document.activeElement).toBe(tile);
    tile.remove();
    open([photo("a")]);
    await Promise.resolve();
    lightboxActor.send(lightboxEvents.closed.create());
    await Promise.resolve();
    expect(document.activeElement).not.toBe(tile);
  });

  it.each([
    { where: "partly below the screen", top: 767, preventScroll: true },
    { where: "partly above the screen", top: -142, preventScroll: true },
    { where: "wholly below the screen", top: 768, preventScroll: false },
    { where: "wholly above the screen", top: -143, preventScroll: false },
  ])("on close, a tile $where is focused with preventScroll $preventScroll", async (at) => {
    open([photo("a")]);
    const tile = document.createElement("figure");
    tile.dataset.photoTile = photoKey(photo("a"));
    vi.spyOn(tile, "getBoundingClientRect").mockReturnValue(new DOMRect(0, at.top, 143, 143));
    const focus = vi.spyOn(tile, "focus");
    document.body.append(tile);
    await Promise.resolve();
    lightboxActor.send(lightboxEvents.closed.create());
    await Promise.resolve();
    expect(window.innerHeight).toBe(768);
    expect(focus).toHaveBeenCalledExactlyOnceWith({ preventScroll: at.preventScroll });
  });

  it("a step from Next leaves focus on Next", async () => {
    const host = open([photo("a"), photo("b"), photo("c")]);
    await Promise.resolve();
    const next = host.querySelector<HTMLElement>("[data-lightbox] [data-part='next'] button");
    expect(next).not.toBeNull();
    next!.focus();
    next!.click();
    await Promise.resolve();
    expect(host.querySelector("[data-lightbox]")?.getAttribute("aria-label")).toBe("b");
    expect(document.activeElement).toBe(next);
  });
});

describe("the viewer while the Admin has Sharing off for a person", () => {
  afterEach(() => {
    closeLightbox();
    Reflect.deleteProperty(window, "BareShell");
    document.body.innerHTML = "";
  });

  async function albumWith(isSharingOff: boolean) {
    hoisted.gateway.folders.mockResolvedValue([
      null,
      {
        folders: [{ id: "f", name: "F", role: "creator", kind: "originals", isSharingOff }],
        activeFolderId: null,
      },
    ]);
    folders.refresh();
    await vi.waitFor(() => expect(folders.state()).toBe("showingAlbums"));
  }

  function mountViewer(p: Photo) {
    openLightbox(p);
    const host = document.createElement("div");
    document.body.append(host);
    render(lightboxView(), host);
    return host;
  }

  it("another person's photo has no Share and no Save, and both come back when it is on again", async () => {
    Object.assign(window, { BareShell: true });
    const theirs = { ...photo("a"), folderId: "f", mine: false };
    await albumWith(true);
    const host = mountViewer(theirs);
    expect(host.querySelector("button[aria-label='Share']")).toBeNull();
    expect(host.querySelector("wa-dropdown-item[value='save']")).toBeNull();
    await albumWith(false);
    await vi.waitFor(() => expect(host.querySelector("button[aria-label='Share']")).not.toBeNull());
    await vi.waitFor(() =>
      expect(host.querySelector("wa-dropdown-item[value='save']")).not.toBeNull(),
    );
  });
});
