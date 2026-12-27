// @vitest-environment happy-dom
import { afterEach, describe, expect, test, vi } from "vite-plus/test";
import { render } from "lit-html";
import type { Photo } from "@justus/core";
import { sharePhotos, sharePhotosActor } from "../machines/share-photos/share-photos";
import { gateway } from "../gateway";
import { gallery, galleryActor } from "../machines/gallery-machine";
import { open as openPage } from "../machines/router-machine";
import { photoTile } from "./gallery";
import { tapTile } from "./share-photos-view";
import { closeLightbox, lightboxView, openLightbox } from "./lightbox";

vi.mock("../gateway", () => ({
  gateway: {
    list: vi.fn(),
    add: vi.fn(),
    upload: vi.fn(),
    remove: vi.fn(),
    folders: vi.fn(),
    copyOut: vi.fn(),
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

afterEach(() => {
  sharePhotos.cancel();
  Reflect.deleteProperty(window, "BareShell");
  closeLightbox();
  document.body.innerHTML = "";
  vi.restoreAllMocks();
});

describe("tapping a tile while photos are picked", () => {
  test("a tap on an own photo picks it and does not open it", () => {
    Object.assign(window, { BareShell: true });
    sharePhotos.pick("f1");
    const open = vi.fn();
    tapTile(own, { open });
    expect(sharePhotosActor.snapshot().context.ids).toEqual(["a"]);
    expect(open).not.toHaveBeenCalled();
  });

  test("a second tap on the same photo puts it back", () => {
    Object.assign(window, { BareShell: true });
    sharePhotos.pick("f1");
    const open = vi.fn();
    tapTile(own, { open });
    tapTile(own, { open });
    expect(sharePhotosActor.snapshot().context.ids).toEqual([]);
    expect(sharePhotosActor.snapshot().path[0]).toBe("pickingPhotos");
    expect(open).not.toHaveBeenCalled();
  });

  test("a tap on somebody else's photo does nothing", () => {
    Object.assign(window, { BareShell: true });
    sharePhotos.pick("f1");
    const open = vi.fn();
    tapTile(others, { open });
    expect(sharePhotosActor.snapshot().context.ids).toEqual([]);
    expect(open).not.toHaveBeenCalled();
  });

  test("after cancel, a tap opens the photo", () => {
    Object.assign(window, { BareShell: true });
    sharePhotos.pick("f1");
    sharePhotos.cancel();
    const open = vi.fn();
    tapTile(own, { open });
    expect(open).toHaveBeenCalledTimes(1);
  });
});

describe("picking ends or shrinks by itself", () => {
  test("going to another page ends the picking", () => {
    openPage("/albums/f1");
    sharePhotos.pick("f1");
    openPage("/settings");
    expect(sharePhotosActor.snapshot().path[0]).toBe("notSharing");
  });

  test("going to another page stops files that are being prepared", () => {
    openPage("/albums/f1");
    vi.spyOn(gateway, "copyOut").mockReturnValue(new Promise(() => {}));
    sharePhotos.now({ folderId: "f1", ids: ["a"] });
    expect(sharePhotosActor.snapshot().path[0]).toBe("preparingFiles");
    openPage("/settings");
    expect(sharePhotosActor.snapshot().path[0]).toBe("notSharing");
  });

  test("a picked photo that is deleted is not shared", () => {
    gallery.photoAdded({ id: "a", folderId: "f1" }, own);
    sharePhotos.pick("f1");
    sharePhotos.toggle("a");
    // Another album shows a photo with the same id: ids are unique only within an album.
    gallery.photoAdded({ id: "a", folderId: "f2" }, photo({ folderId: "f2" }));
    gallery.holdRemove("a", "f1");
    expect(sharePhotosActor.snapshot().context.ids).toEqual([]);
    expect(sharePhotosActor.snapshot().path[0]).toBe("pickingPhotos");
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
    sharePhotos.pick("f1");
    expect(tile?.getAttribute("aria-pressed")).toBe("false");
    sharePhotos.toggle("a");
    expect(tile?.getAttribute("aria-pressed")).toBe("true");
    sharePhotos.cancel();
    expect(tile?.hasAttribute("aria-pressed")).toBe(false);
  });
});

describe("the open photo's menu offers Share", () => {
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
    expect(host.querySelector("wa-dropdown-item[value='share']")).not.toBeNull();
  });

  test("does not offer Share for somebody else's photo", () => {
    Object.assign(window, { BareShell: true });
    const host = mountWith(others);
    expect(host.querySelector("wa-dropdown-item[value='share']")).toBeNull();
  });
});
