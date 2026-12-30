// @vitest-environment happy-dom
import { afterEach, describe, expect, test, vi } from "vite-plus/test";
import { html, render } from "lit-html";
import type { FolderSummary, Photo } from "@justus/core";
import { pickOf, sharePhotos, sharePhotosActor } from "../machines/share-photos/share-photos";
import { gateway } from "../gateway";
import { kidModeActor } from "../kid-mode/kid-mode";
import { folders, foldersActor } from "../machines/folders-machine";
import { gallery, galleryActor } from "../machines/gallery-machine";
import { open as openPage } from "../machines/router-machine";
import { photoTile } from "./gallery";
import { albumToolsClass, sharePhotosBar, tapTile } from "./share-photos-view";
import { chooseInViewerMenu, viewerMenuItems } from "./viewer-menu.test-helper";
import { NOT_HERE } from "./share-photos-bar";
import { LONG_AFTER_MS } from "../machines/share-photos/share-photos-machine";
import { closeLightbox, lightboxView, openLightbox, step as stepPhoto } from "./lightbox";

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
  vi.useRealTimers();
  document.body.innerHTML = "";
  vi.restoreAllMocks();
  vi.clearAllMocks();
});

interface AlbumHoldsOptions extends Pick<FolderSummary, "notice" | "isSharingOff"> {
  role?: FolderSummary["role"];
}

interface OpenInOptions extends AlbumHoldsOptions {
  photo: Photo;
}

/** The album `f1` holds originals, or smaller copies; you are its creator unless a role says otherwise. */
function albumHolds(kind: FolderSummary["kind"], options: AlbumHoldsOptions = {}): void {
  const { context, ...rest } = foldersActor.snapshot();
  const folders = [{ id: "f1", role: "creator", kind, ...options }];
  vi.spyOn(foldersActor, "snapshot").mockReturnValue({
    ...rest,
    context: { ...context, folders },
  } as never);
}

describe("tapping a tile while photos are picked", () => {
  test("a tap on an own photo picks it and does not open it", () => {
    Object.assign(window, { BareShell: true });
    sharePhotos.pick(smallCopies);
    const open = vi.fn();
    tapTile(own, { open });
    expect(picks()).toEqual(["a"]);
    expect(open).not.toHaveBeenCalled();
  });

  test("in an Originals album the person was removed from, only their own can be picked", () => {
    Object.assign(window, { BareShell: true });
    albumHolds("originals", { notice: { kind: "removed" } });
    sharePhotos.pick({ id: "f1", kind: "originals" });
    const open = vi.fn();
    tapTile(others, { open });
    expect(picks()).toEqual([]);
    tapTile(own, { open });
    expect(picks()).toEqual(["a"]);
    expect(open).not.toHaveBeenCalled();
  });

  test("a person who is removed while they pick keeps only their own picks", () => {
    Object.assign(window, { BareShell: true });
    gallery.photoAdded({ id: "a", folderId: "f1" }, own);
    gallery.photoAdded({ id: "b", folderId: "f1" }, others);
    sharePhotos.pick({ id: "f1", kind: "originals" });
    const open = vi.fn();
    tapTile(others, { open });
    tapTile(own, { open });
    expect(picks()).toEqual(["b", "a"]);
    albumHolds("originals", { notice: { kind: "removed" } });
    vi.mocked(gateway.folders).mockResolvedValue([new Error("offline"), null] as never);
    folders.refresh();
    expect(picks()).toEqual(["a"]);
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

describe("sharing an open photo that has to be fetched first", () => {
  let endCopy: (answer: unknown) => void = () => {};

  /** Two photos that can be shared, the first one open, and its Share pressed. */
  async function shareOpenPhoto(first = own) {
    vi.useFakeTimers();
    Object.assign(window, { BareShell: true });
    vi.spyOn(gateway, "copyOut").mockReturnValue(
      new Promise((resolve) => (endCopy = resolve)) as never,
    );
    vi.spyOn(gateway.share, "sendFiles").mockResolvedValue([null, { shown: true }] as never);
    const next = photo({ id: "c", name: "c" });
    openLightbox(first, [first, next]);
    const host = document.createElement("div");
    document.body.append(host);
    render(html`${lightboxView()}${sharePhotosBar()}`, host);
    // An opened photo first gives focus to Close.
    await vi.advanceTimersByTimeAsync(0);
    const share = host.querySelector<HTMLElement>("button[aria-label='Share']");
    share?.focus();
    share?.click();
    function bar() {
      return host.querySelector("[data-viewer-share]");
    }
    return {
      host,
      share,
      status: () => bar()?.querySelector("[role=status]")?.textContent?.trim(),
      cancel: () => bar()?.querySelector("button"),
      isInfoUnseen: () => share?.closest(".invisible") !== null,
    };
  }

  function step() {
    return sharePhotosActor.snapshot().path[0];
  }

  function waitLong() {
    return vi.advanceTimersByTimeAsync(LONG_AFTER_MS);
  }

  test("says so and offers Cancel after a moment, once, in place of the photo's buttons", async () => {
    const { host, share, status, cancel, isInfoUnseen } = await shareOpenPhoto();
    await vi.advanceTimersByTimeAsync(LONG_AFTER_MS - 1);
    expect([status(), cancel(), isInfoUnseen()]).toEqual(["", null, false]);
    await waitLong();
    expect([status(), isInfoUnseen()]).toEqual(["Getting it ready…", true]);
    expect(document.activeElement).toBe(cancel());
    expect(host.querySelector("[data-share-bar]")).toBeNull();

    cancel()?.click();
    await vi.advanceTimersByTimeAsync(0);
    expect([step(), status(), cancel(), isInfoUnseen()]).toEqual(["notSharing", "", null, false]);
    expect(gateway.cancelCopyOut).toHaveBeenCalledOnce();
    expect(document.activeElement).toBe(share);
  });

  test("shows nothing when the file is here", async () => {
    const { status } = await shareOpenPhoto();
    endCopy([null, { name: "a.jpg" }]);
    await waitLong();
    expect(gateway.share.sendFiles).toHaveBeenCalledOnce();
    expect([step(), status()]).toEqual(["notSharing", ""]);
  });

  test("goes on, with its words, over the next photo", async () => {
    const { status, cancel } = await shareOpenPhoto();
    await waitLong();
    stepPhoto(1);
    expect([step(), status()]).toEqual(["preparingFiles", "Getting it ready…"]);
    endCopy([null, { name: "a.jpg" }]);
    await vi.advanceTimersByTimeAsync(0);
    expect(gateway.share.sendFiles).toHaveBeenCalledOnce();
    expect([status(), cancel()]).toEqual(["", null]);
  });

  test("no phone could give it: the line over the photo stops saying it is on its way", async () => {
    const ada = { key: "ada", name: "Ada", connected: true };
    const nobody = { quiet: [], unsure: [], waiting: [], previews: [], former: [], left: [] };
    const holders = { kind: "inAlbum", here: false, previewHere: true, others: [ada], ...nobody };
    albumHolds("originals");
    const { host } = await shareOpenPhoto({
      ...others,
      thumbUrl: "/small/b",
      holders: holders as Photo["holders"],
    });
    function line() {
      return host.querySelector("[data-small-copy]")?.textContent?.trim();
    }
    await waitLong();
    const lines = [line()];
    endCopy([Object.assign(new Error("not here"), { code: NOT_HERE }), null]);
    await vi.advanceTimersByTimeAsync(0);
    lines.push(line());
    expect(lines).toEqual([
      "Small copy. Getting the full photo…",
      "Small copy. Couldn't get the full photo.",
    ]);
  });

  test("Escape closes the photo and stops it, and nothing is shared later", async () => {
    const { host } = await shareOpenPhoto();
    await waitLong();
    document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
    await vi.advanceTimersByTimeAsync(1000);
    expect(host.querySelector("[data-lightbox]")).toBeNull();
    expect(step()).toBe("notSharing");
    expect(gateway.cancelCopyOut).toHaveBeenCalledOnce();
    endCopy([null, { name: "a.jpg" }]);
    await vi.advanceTimersByTimeAsync(0);
    expect(gateway.share.sendFiles).not.toHaveBeenCalled();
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

  function openIn(kind: FolderSummary["kind"], options: OpenInOptions) {
    const { photo: shown, ...album } = options;
    albumHolds(kind, album);
    const info = mountWith(shown).querySelector("[data-part=info]");
    return {
      info,
      hasShare: info?.querySelector("button[aria-label='Share']") !== null,
      menu: info ? viewerMenuItems(info) : [],
    };
  }

  test("in an Originals album a phone shares and saves everybody's photos, and copies none", () => {
    Object.assign(window, { BareShell: true });
    const { hasShare, menu } = openIn("originals", { photo: own });
    expect({ hasShare, menu }).toEqual({
      hasShare: true,
      menu: ["Details", "Save to Photos", "Cover photo", "Delete"],
    });
    closeLightbox();
    const theirs = openIn("originals", { photo: others });
    expect(theirs).toMatchObject({
      hasShare: true,
      menu: ["Details", "Save to Photos", "Cover photo", "Report", "Delete"],
    });
  });

  test("in an Originals album the person was removed from, only their own go out", () => {
    Object.assign(window, { BareShell: true });
    const removed = { notice: { kind: "removed" as const } };
    const mine = openIn("originals", { photo: own, ...removed });
    expect(mine).toMatchObject({ hasShare: true, menu: ["Details", "Save to Photos", "Delete"] });
    closeLightbox();
    const theirs = openIn("originals", { photo: others, ...removed });
    expect(theirs).toMatchObject({ hasShare: false, menu: ["Details", "Report", "Delete"] });
  });

  test("with Sharing off for you, others' photos have no Share and no Save, and yours have both", () => {
    Object.assign(window, { BareShell: true });
    const limited = { role: "member" as const, isSharingOff: true as const };
    const theirs = openIn("originals", { photo: others, ...limited });
    expect(theirs).toMatchObject({ hasShare: false, menu: ["Details", "Report"] });
    closeLightbox();
    const mine = openIn("originals", { photo: own, ...limited });
    expect(mine).toMatchObject({ hasShare: true, menu: ["Details", "Save to Photos", "Delete"] });
  });

  test("in an Originals album a computer saves to Downloads and does not share", () => {
    Object.assign(window, { __ekrooh: { bootstrap: "key" } });
    const own1 = openIn("originals", { photo: own });
    expect(own1).toMatchObject({
      hasShare: false,
      menu: ["Details", "Save to Downloads", "Cover photo", "Delete"],
    });
  });

  test("in an Originals album a page in a browser has no Share and no Save", () => {
    const { hasShare, menu } = openIn("originals", { photo: own });
    expect({ hasShare, menu }).toEqual({
      hasShare: false,
      menu: ["Details", "Cover photo", "Delete"],
    });
  });

  test("in an album of smaller copies nothing is saved, and your own is still copied", () => {
    Object.assign(window, { BareShell: true });
    const { hasShare, menu } = openIn(undefined, { photo: own });
    expect({ hasShare, menu }).toEqual({
      hasShare: true,
      menu: ["Details", "Copy to another album", "Cover photo", "Delete"],
    });
  });

  test("in an album of smaller copies the Admin gets Report and Delete for someone else's photo", () => {
    const { menu } = openIn(undefined, { photo: others });
    expect(menu).toEqual(["Details", "Cover photo", "Report", "Delete"]);
  });

  test("as a reader of the album, someone else's photo gets Details and Report, no Delete", () => {
    const { menu } = openIn("originals", { photo: others, role: "reader" });
    expect(menu).toEqual(["Details", "Report"]);
  });

  test("Next pressed by a screen reader with the menu open gives the next photo its own items", () => {
    albumHolds(undefined, { role: "reader" });
    const mine = photo({ id: "mine", mine: true, folderId: undefined });
    const host = mountWith(mine);
    openLightbox(mine, [mine, others]);
    render(lightboxView(), host);
    const menu = host.querySelector("wa-dropdown");
    menu?.setAttribute("open", "");
    Object.assign(menu ?? {}, { open: true });
    host.querySelector<HTMLElement>("button[aria-label='Next']")?.click();
    render(lightboxView(), host);
    expect(viewerMenuItems(host)).toEqual(["Details", "Report"]);
  });

  test("a photo without a folder gets Details only", () => {
    const { menu } = openIn(undefined, { photo: photo({ id: "c", folderId: undefined }) });
    expect(menu).toEqual(["Details"]);
  });

  test("before the album list is there, someone else's photo has no Delete; as creator it comes last", async () => {
    const host = mountWith(others);
    const info = host.querySelector("[data-part=info]");
    expect(info ? viewerMenuItems(info) : []).toEqual(["Details", "Report"]);
    vi.mocked(gateway.folders).mockResolvedValueOnce([
      null,
      { folders: [{ id: "f1", name: "Album", role: "creator" }], asks: [], offers: [] },
    ] as never);
    folders.refresh();
    await foldersActor.settled();
    const after = host.querySelector("[data-part=info]");
    expect(after ? viewerMenuItems(after) : []).toEqual([
      "Details",
      "Cover photo",
      "Report",
      "Delete",
    ]);
  });

  test("Kid mode has neither", () => {
    Object.assign(window, { BareShell: true });
    vi.spyOn(kidModeActor, "snapshot").mockReturnValue({ path: ["on"], context: {} } as never);
    expect(openIn("originals", { photo: others })).toMatchObject({ hasShare: false, menu: [] });
  });

  test("Save writes that person's photo as a file and saves it on the phone", async () => {
    Object.assign(window, { BareShell: true });
    vi.spyOn(gateway, "copyOut").mockResolvedValue([null, { name: "b.heic" }] as never);
    vi.spyOn(gateway.share, "saveFiles").mockResolvedValue([null, { saved: 1 }] as never);
    const { info } = openIn("originals", { photo: others });
    chooseInViewerMenu(info ?? document, { value: "save" });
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

describe("the Admin turns Sharing off for a person while they are shared", () => {
  test("picks of others are dropped and picks of your own stay", () => {
    Object.assign(window, { BareShell: true });
    gallery.photoAdded({ id: "a", folderId: "f1" }, own);
    gallery.photoAdded({ id: "b", folderId: "f1" }, others);
    sharePhotos.pick({ id: "f1", kind: "originals" });
    const open = vi.fn();
    tapTile(others, { open });
    tapTile(own, { open });
    expect(picks()).toEqual(["b", "a"]);
    albumHolds("originals", { isSharingOff: true });
    vi.mocked(gateway.folders).mockResolvedValue([new Error("offline"), null] as never);
    folders.refresh();
    expect(picks()).toEqual(["a"]);
  });

  test("a share of others' photos that is being prepared is cancelled", () => {
    Object.assign(window, { BareShell: true });
    openPage("/albums/f1");
    albumHolds("originals");
    vi.spyOn(gateway, "copyOut").mockReturnValue(new Promise(() => {}));
    sharePhotos.now({ folderId: "f1", photos: [pickOf(others)], aim: "share" });
    expect(sharePhotosActor.snapshot().path[0]).toBe("preparingFiles");
    albumHolds("originals", { isSharingOff: true });
    vi.mocked(gateway.folders).mockResolvedValue([new Error("offline"), null] as never);
    folders.refresh();
    expect(sharePhotosActor.snapshot().path[0]).toBe("notSharing");
    const { batch } = vi.mocked(gateway.copyOut).mock.calls[0][0];
    expect(gateway.cancelCopyOut).toHaveBeenCalledExactlyOnceWith(batch);
  });

  test("a share of only your own photos that is being prepared goes on", () => {
    Object.assign(window, { BareShell: true });
    openPage("/albums/f1");
    albumHolds("originals");
    vi.spyOn(gateway, "copyOut").mockReturnValue(new Promise(() => {}));
    sharePhotos.now({ folderId: "f1", photos: [pickOf(own)], aim: "share" });
    expect(sharePhotosActor.snapshot().path[0]).toBe("preparingFiles");
    albumHolds("originals", { isSharingOff: true });
    vi.mocked(gateway.folders).mockResolvedValue([new Error("offline"), null] as never);
    folders.refresh();
    expect(sharePhotosActor.snapshot().path[0]).toBe("preparingFiles");
    expect(gateway.cancelCopyOut).not.toHaveBeenCalled();
  });
});
