// @vitest-environment happy-dom
import type { Photo } from "@justus/core";
import { html, render } from "lit-html";
import { afterEach, beforeEach, expect, test, vi } from "vite-plus/test";

const hoisted = vi.hoisted(() => ({
  gateway: { list: vi.fn(), add: vi.fn(), upload: vi.fn(), remove: vi.fn(), folders: vi.fn() },
}));
vi.mock("../gateway", () => ({ bus: {}, gateway: hoisted.gateway }));
vi.mock("./confirm", () => ({ confirmAction: vi.fn(async () => true) }));
vi.mock("./toast", () => ({ toast: vi.fn(() => () => {}) }));

import { gallery, galleryActor, photoKey, shownPhotos } from "../machines/gallery-machine";
import { lightboxActor } from "../machines/lightbox-machine";
import { scopePhotos } from "./gallery";
import { deleteFromLightbox, lightboxView, openLightbox } from "./lightbox";
import { toast } from "./toast";
import { confirmAction } from "./confirm";
import { chooseInViewerMenu } from "./viewer-menu.test-helper";
import { folders, foldersActor } from "../machines/folders-machine";

/** Newest first, as the grid shows them. */
const [first, middle, last] = ["first", "middle", "last"].map((id, at): Photo => ({
  id,
  url: `blob:${id}`,
  name: id,
  mime: "image/jpeg",
  size: 1,
  addedAt: 1000 - at,
  member: { key: "m", name: "M" },
}));

async function albumHolds(photos: Photo[]) {
  hoisted.gateway.list.mockResolvedValueOnce([null, { photos }]);
  gallery.load();
  await vi.waitFor(() => expect(galleryActor.snapshot().context.photos).toEqual(photos));
}

beforeEach(() => {
  const empty = () => html`<p>No photos yet</p>`;
  const grid = { scope: { kind: "all" }, sort: "added", density: "comfortable", empty } as const;
  render(html`${scopePhotos(galleryActor, grid)} ${lightboxView()}`, document.body);
});

afterEach(() => {
  for (const { id, folderId } of [first, middle, last]) gallery.undoRemove(id, folderId);
  render(null, document.body);
  document.querySelector("body > [inert]")?.remove();
  vi.restoreAllMocks();
});

function focusedTile() {
  const { activeElement } = document;
  return activeElement instanceof HTMLElement ? activeElement.dataset.photoTile : undefined;
}

test.each([
  { deleted: first, focused: middle },
  { deleted: middle, focused: last },
  { deleted: last, focused: middle },
])("after deleting $deleted.id, focus is on $focused.id", async ({ deleted, focused }) => {
  await albumHolds([first, middle, last]);
  openLightbox(deleted, shownPhotos(galleryActor.snapshot().context));
  await deleteFromLightbox(deleted);
  await vi.waitFor(() => expect(focusedTile()).toBe(photoKey(focused)));
});

test("the picture that fades out where the deleted photo was does not take the focus", async () => {
  const fading = { finished: new Promise(() => {}) };
  vi.spyOn(Element.prototype, "getAnimations").mockReturnValue([]);
  vi.spyOn(Element.prototype, "animate").mockReturnValue(fading as unknown as Animation);
  vi.spyOn(Element.prototype, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 0, 9, 9));
  await albumHolds([first, middle, last]);
  openLightbox(middle, [first, middle, last]);
  await deleteFromLightbox(middle);
  await vi.waitFor(() => expect(focusedTile()).toBe(photoKey(last)));
  expect(document.querySelectorAll("[data-photo-tile][inert]")).toHaveLength(1);
});

test("after deleting the only photo, focus is on the empty grid", async () => {
  await albumHolds([first]);
  openLightbox(first, [first]);
  await deleteFromLightbox(first);
  await vi.waitFor(() =>
    expect(document.activeElement).toBe(document.querySelector("[data-album-photos]")),
  );
});

test("Undo brings the photo back with focus on it", async () => {
  await albumHolds([first, middle, last]);
  openLightbox(middle, [first, middle, last]);
  await deleteFromLightbox(middle);
  await vi.waitFor(() => expect(focusedTile()).toBe(photoKey(last)));
  vi.mocked(toast).mock.lastCall?.[1]?.action?.run();
  await vi.waitFor(() => expect(focusedTile()).toBe(photoKey(middle)));
});

test("when somebody else deletes the open photo, focus is on the photo after it", async () => {
  await albumHolds([first, middle, last]);
  openLightbox(middle, [first, middle, last]);
  await albumHolds([first, last]);
  expect(lightboxActor.snapshot().context.photo).toBeUndefined();
  await vi.waitFor(() => expect(focusedTile()).toBe(photoKey(last)));
});

test("cancelling Delete from the ⋮ menu leaves focus on the menu's button", async () => {
  hoisted.gateway.folders.mockResolvedValueOnce([
    null,
    { folders: [{ id: "f1", name: "Album", role: "creator" }], asks: [], offers: [] },
  ]);
  folders.refresh();
  await foldersActor.settled();
  const owned = { ...middle, folderId: "f1", mine: true };
  await albumHolds([owned]);
  openLightbox(owned, [owned]);
  const trigger = document.querySelector<HTMLElement>("[data-viewer-menu]");
  expect(trigger).not.toBeNull();
  // An opened photo first gives focus to Close; the menu is picked after that.
  await vi.waitFor(() => expect(document.activeElement?.getAttribute("aria-label")).toBe("Close"));
  let focusWhenAsked: Element | null = null;
  vi.mocked(confirmAction).mockImplementationOnce(async () => {
    focusWhenAsked = document.activeElement;
    return false;
  });
  chooseInViewerMenu(document, { value: "delete" });
  await vi.waitFor(() => expect(confirmAction).toHaveBeenCalledOnce());
  expect(focusWhenAsked).toBe(trigger);
  expect(document.activeElement).toBe(trigger);
});
