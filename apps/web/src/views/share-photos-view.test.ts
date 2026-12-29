// @vitest-environment happy-dom
import { afterEach, describe, expect, test, vi } from "vite-plus/test";
import { html, render } from "lit-html";
import type { FolderSummary, Photo } from "@justus/core";
import { pickOf, sharePhotos, sharePhotosActor } from "../machines/share-photos/share-photos";
import { gateway } from "../gateway";
import { kidModeActor } from "../kid-mode/kid-mode";
import { foldersActor } from "../machines/folders-machine";
import { gallery, galleryActor } from "../machines/gallery-machine";
import { open as openPage } from "../machines/router-machine";
import { photoTile } from "./gallery";
import { albumToolsClass, tapTile } from "./share-photos-view";
import { closeLightbox, lightboxView, openLightbox } from "./lightbox";

vi.mock("../gateway", () => ({
  gateway: {
    list: vi.fn(),
    add: vi.fn(),
    upload: vi.fn(),
    remove: vi.fn(),
    folders: vi.fn(),
    copyOut: vi.fn(),
    cancelCopyOut: vi.fn(async () => [null, { cancelled: true }]),
    saveOut: vi.fn(),
    share: { sendFiles: vi.fn(), saveFiles: vi.fn() },
  },
}));
vi.mock("./confirm", () => ({ confirmAction: vi.fn(async () => true) }));
vi.mock("./toast", () => ({ toast: vi.fn() }));
vi.mock("./report-sheet", () => ({ openReportSheet: vi.fn() }));

const photo = (over: Partial<Photo>): Photo =>
  ({
    id: "a",
    url: "blob:a",
    name: "a",
    mime: "image/jpeg",
    size: 1,
    addedAt: 0,
    member: { key: "drive-key-me", name: "Me" },
    folderId: "f1",
    mine: true,
    ...over,
  }) as Photo;

const own = photo({ id: "a", mine: true });
const others = photo({ id: "b", mine: false, member: { key: "drive-key-ben", name: "Ben" } });

const smallCopies = { id: "f1", kind: undefined };
const picks = () => sharePhotosActor.snapshot().context.photos.map(({ id }) => id);

afterEach(() => {
  sharePhotos.cancel();
  Reflect.deleteProperty(window, "BareShell");
  Reflect.deleteProperty(window, "__ekrooh");
  closeLightbox();
  document.body.innerHTML = "";
  vi.restoreAllMocks();
  vi.clearAllMocks();
});

describe("tapping a tile while photos are picked", () => {
  test("a tap on an own photo picks it and does not open it", () => {
    Object.assign(window, { BareShell: true });
    sharePhotos.pick(smallCopies);
    const open = vi.fn();
    tapTile(own, { open });
    expect(picks()).toEqual(["a"]);
    expect(open).not.toHaveBeenCalled();
  });

  test("a second tap on the same photo puts it back", () => {
    Object.assign(window, { BareShell: true });
    sharePhotos.pick(smallCopies);
    const open = vi.fn();
    tapTile(own, { open });
    tapTile(own, { open });
    expect(picks()).toEqual([]);
    expect(sharePhotosActor.snapshot().path[0]).toBe("pickingPhotos");
    expect(open).not.toHaveBeenCalled();
  });

  test("a tap on somebody else's photo does nothing", () => {
    Object.assign(window, { BareShell: true });
    sharePhotos.pick(smallCopies);
    const open = vi.fn();
    tapTile(others, { open });
    expect(picks()).toEqual([]);
    expect(open).not.toHaveBeenCalled();
  });

  test("after cancel, a tap opens the photo", () => {
    Object.assign(window, { BareShell: true });
    sharePhotos.pick(smallCopies);
    sharePhotos.cancel();
    const open = vi.fn();
    tapTile(own, { open });
    expect(open).toHaveBeenCalledTimes(1);
  });
});

describe("picking ends or shrinks by itself", () => {
  test("going to another page ends the picking", () => {
    openPage("/albums/f1");
    sharePhotos.pick(smallCopies);
    openPage("/settings");
    expect(sharePhotosActor.snapshot().path[0]).toBe("notSharing");
  });

  test("going to another page stops files that are being prepared", () => {
    openPage("/albums/f1");
    vi.spyOn(gateway, "copyOut").mockReturnValue(new Promise(() => {}));
    sharePhotos.now({ folderId: "f1", photos: [pickOf(own)], aim: "share" });
    expect(sharePhotosActor.snapshot().path[0]).toBe("preparingFiles");
    expect(gateway.cancelCopyOut).not.toHaveBeenCalled();
    openPage("/settings");
    expect(sharePhotosActor.snapshot().path[0]).toBe("notSharing");
    const { batch } = vi.mocked(gateway.copyOut).mock.calls[0][0];
    expect(gateway.cancelCopyOut).toHaveBeenCalledExactlyOnceWith(batch);
  });

  test("a picked photo that is deleted is not shared", () => {
    gallery.photoAdded({ id: "a", folderId: "f1" }, own);
    sharePhotos.pick(smallCopies);
    sharePhotos.toggle(own);
    // Another album shows a photo with the same id: ids are unique only within an album.
    gallery.photoAdded({ id: "a", folderId: "f2" }, photo({ folderId: "f2" }));
    gallery.holdRemove("a", "f1");
    expect(picks()).toEqual([]);
    expect(sharePhotosActor.snapshot().path[0]).toBe("pickingPhotos");
  });
});

describe("a share of picked photos that reached no app", () => {
  function shareAndFail() {
    vi.spyOn(gateway, "copyOut").mockResolvedValue([new Error("no space left"), null] as never);
    openPage("/albums/f1");
    gallery.photoAdded({ id: "a", folderId: "f1" }, own);
    gallery.photoAdded({ id: "c", folderId: "f1" }, photo({ id: "c" }));
    sharePhotos.pick(smallCopies);
    sharePhotos.toggle(own);
    sharePhotos.toggle(photo({ id: "c" }));
    sharePhotos.sendPicked("share");
    return sharePhotosActor;
  }

  test("keeps the picks, and going to another page still clears them", async () => {
    await shareAndFail().settled();
    expect(sharePhotosActor.snapshot().path[0]).toBe("pickingPhotos");
    expect(picks()).toEqual(["a", "c"]);
    openPage("/settings");
    expect(sharePhotosActor.snapshot().path[0]).toBe("notSharing");
    expect(picks()).toEqual([]);
  });

  test("drops a photo that was deleted while the files were made", async () => {
    const sharing = shareAndFail();
    gallery.holdRemove("c", "f1");
    await sharing.settled();
    expect(picks()).toEqual(["a"]);
  });
});

describe("the album's top buttons", () => {
  test("are unseen while the album's photos are shared, and back after Cancel", () => {
    const host = document.createElement("div");
    render(html`<div class=${albumToolsClass("f1")}></div>`, host);
    const isUnseen = () => host.firstElementChild?.classList.contains("invisible");
    const seen = [isUnseen()];
    sharePhotos.pick(smallCopies);
    seen.push(isUnseen());
    sharePhotos.cancel();
    seen.push(isUnseen());
    sharePhotos.pick({ id: "f2", kind: undefined });
    seen.push(isUnseen());
    expect(seen).toEqual([false, true, false, false]);
  });
});

describe("the tile on the album page", () => {
  test("tells a screen reader whether it is picked, and stops when sharing ends", () => {
    Object.assign(window, { BareShell: true });
    const host = document.createElement("div");
    document.body.append(host);
    render(photoTile(own, [own], undefined, "album"), host);
    const tile = host.querySelector("[data-photo-tile]");
    expect(tile?.hasAttribute("aria-pressed")).toBe(false);
    sharePhotos.pick(smallCopies);
    expect(tile?.getAttribute("aria-pressed")).toBe("false");
    sharePhotos.toggle(own);
    expect(tile?.getAttribute("aria-pressed")).toBe("true");
    sharePhotos.cancel();
    expect(tile?.hasAttribute("aria-pressed")).toBe(false);
  });
});

describe("the open photo shows Share", () => {
  function mountWith(p: Photo) {
    vi.spyOn(galleryActor, "snapshot").mockReturnValue({
      context: { photos: [p], heldRemoves: [] },
      path: [],
    } as never);
    openLightbox(p);
    const host = document.createElement("div");
    document.body.append(host);
    render(lightboxView(), host);
    return host;
  }

  test("offers Share for an own photo in a phone app", () => {
    Object.assign(window, { BareShell: true });
    const host = mountWith(own);
    expect(host.querySelector("[data-part=info] button[aria-label='Share']")).not.toBeNull();
  });

  test("does not offer Share for somebody else's photo", () => {
    Object.assign(window, { BareShell: true });
    const host = mountWith(others);
    expect(host.querySelector("button[aria-label='Share']")).toBeNull();
  });

  function openIn(kind: FolderSummary["kind"], p: Photo) {
    const { context, ...rest } = foldersActor.snapshot();
    const folders = [{ id: "f1", role: "creator", kind }];
    vi.spyOn(foldersActor, "snapshot").mockReturnValue({
      ...rest,
      context: { ...context, folders },
    } as never);
    const info = mountWith(p).querySelector("[data-part=info]");
    const items = [...(info?.querySelectorAll("wa-dropdown-item") ?? [])];
    return {
      info,
      hasShare: info?.querySelector("button[aria-label='Share']") !== null,
      menu: items.map((item) => item.textContent?.trim()),
    };
  }

  test("in an Originals album a phone shares and saves everybody's photos, and copies none", () => {
    Object.assign(window, { BareShell: true });
    const { hasShare, menu, info } = openIn("originals", own);
    expect({ hasShare, menu }).toEqual({ hasShare: true, menu: ["Save to Photos"] });
    expect(info?.querySelector("button[aria-label='Delete']")).not.toBeNull();
    closeLightbox();
    const theirs = openIn("originals", others);
    expect(theirs).toMatchObject({ hasShare: true, menu: ["Save to Photos", "Report"] });
  });

  test("in an Originals album a computer saves to Downloads and does not share", () => {
    Object.assign(window, { __ekrooh: { bootstrap: "key" } });
    const own1 = openIn("originals", own);
    expect(own1).toMatchObject({ hasShare: false, menu: ["Save to Downloads"] });
  });

  test("in an Originals album a page in a browser has neither, and no empty menu", () => {
    const { hasShare, info } = openIn("originals", own);
    expect(hasShare).toBe(false);
    expect(info?.querySelector("wa-dropdown")).toBeNull();
  });

  test("in an album of smaller copies nothing is saved, and your own is still copied", () => {
    Object.assign(window, { BareShell: true });
    const { hasShare, menu } = openIn(undefined, own);
    expect({ hasShare, menu }).toEqual({ hasShare: true, menu: ["Copy to another album"] });
  });

  test("Kid mode has neither", () => {
    Object.assign(window, { BareShell: true });
    vi.spyOn(kidModeActor, "snapshot").mockReturnValue({ path: ["on"], context: {} } as never);
    expect(openIn("originals", others)).toMatchObject({ hasShare: false, menu: [] });
  });

  test("Save writes that person's photo as a file and saves it on the phone", async () => {
    Object.assign(window, { BareShell: true });
    vi.spyOn(gateway, "copyOut").mockResolvedValue([null, { name: "b.heic" }] as never);
    vi.spyOn(gateway.share, "saveFiles").mockResolvedValue([null, { saved: 1 }] as never);
    const { info } = openIn("originals", others);
    const chosen = new CustomEvent("wa-select", { detail: { item: { value: "save" } } });
    info?.querySelector("wa-dropdown")?.dispatchEvent(chosen);
    await sharePhotosActor.settled();
    const [[wanted]] = vi.mocked(gateway.copyOut).mock.calls;
    expect(wanted).toMatchObject({ id: "b", memberKey: "drive-key-ben", folderId: "f1" });
    const files = { batch: wanted.batch, names: ["b.heic"] };
    expect(gateway.share.saveFiles).toHaveBeenCalledExactlyOnceWith(files);
    expect(gateway.cancelCopyOut).toHaveBeenCalledExactlyOnceWith(wanted.batch);
  });

  test("Save on a computer moves the files to Downloads", async () => {
    Object.assign(window, { __ekrooh: { bootstrap: "key" } });
    vi.spyOn(gateway, "copyOut").mockResolvedValue([null, { name: "b.heic" }] as never);
    vi.spyOn(gateway, "saveOut").mockResolvedValue([null, { saved: 1, folder: "" }] as never);
    sharePhotos.now({ folderId: "f1", photos: [pickOf(others)], aim: "save" });
    await sharePhotosActor.settled();
    expect(gateway.saveOut).toHaveBeenCalledOnce();
    expect(gateway.share.saveFiles).not.toHaveBeenCalled();
  });
});
