// @vitest-environment happy-dom
import { afterEach, expect, it, vi } from "vite-plus/test";
import { render } from "lit-html";
import type { FolderSummary, Photo } from "@justus/core";
import { copy } from "../copy/copy";
import { folders, foldersActor } from "../machines/folders-machine";
import { closeLightbox, lightboxView, openLightbox } from "./lightbox";
import { chooseInViewerMenu } from "./viewer-menu.test-helper";

const hoisted = vi.hoisted(() => ({ gateway: { folders: vi.fn(), setCover: vi.fn() } }));
vi.mock("../gateway", () => ({ gateway: hoisted.gateway }));

const photo: Photo = {
  id: "p1",
  url: "blob:p1",
  name: "p1.jpg",
  mime: "image/jpeg",
  size: 1,
  addedAt: 0,
  member: { key: "ben", name: "Ben" },
  folderId: "f1",
};

/** Opens the photo in an album this phone has with `album`; answers with its viewer. */
async function viewerIn(album: Pick<FolderSummary, "role" | "cover" | "notice">) {
  hoisted.gateway.folders.mockResolvedValue([
    null,
    { folders: [{ id: "f1", name: "Hytta", members: 2, ...album }], activeFolderId: "f1" },
  ]);
  folders.refresh();
  await foldersActor.settled();
  openLightbox(photo, [photo]);
  const host = document.createElement("div");
  document.body.append(host);
  render(lightboxView(), host);
  return host;
}

interface CoverItem extends HTMLElement {
  checked?: boolean;
}

function coverItem(host: HTMLElement): CoverItem | null {
  return host.querySelector<CoverItem>("wa-dropdown-item[value='cover']");
}

afterEach(() => {
  closeLightbox();
  document.body.innerHTML = "";
  hoisted.gateway.setCover.mockReset();
});

it.each(["member", "reader"] as const)("a %s has no Cover photo in the menu", async (role) => {
  expect(coverItem(await viewerIn({ role, cover: "ben:p1" }))).toBeNull();
});

it("an album from an old version has no Cover photo in the menu", async () => {
  const notice = { kind: "oldVersion" } as const;
  expect(coverItem(await viewerIn({ role: "creator", notice }))).toBeNull();
});

it("the Admin marks a photo of somebody else, and the item is ticked then", async () => {
  const host = await viewerIn({ role: "creator" });
  const tick = coverItem(host);
  expect([tick?.textContent?.trim(), tick?.getAttribute("type"), tick?.checked]).toEqual([
    copy("lightbox.cover_photo"),
    "checkbox",
    false,
  ]);
  hoisted.gateway.setCover.mockResolvedValue([null, { ok: true }]);
  hoisted.gateway.folders.mockResolvedValue([
    null,
    { folders: [{ id: "f1", name: "Hytta", members: 2, role: "creator", cover: "ben:p1" }] },
  ]);
  chooseInViewerMenu(host, { value: "cover" });
  expect(coverItem(host)?.hasAttribute("disabled")).toBe(true);
  await foldersActor.settled();
  expect(hoisted.gateway.setCover).toHaveBeenCalledWith({ folderId: "f1", cover: "ben:p1" });
  await vi.waitFor(() => expect(coverItem(host)?.checked).toBe(true));
  expect(coverItem(host)?.hasAttribute("disabled")).toBe(false);
});

it("a tap on the ticked item takes the mark off", async () => {
  const host = await viewerIn({ role: "creator", cover: "ben:p1" });
  expect(coverItem(host)?.checked).toBe(true);
  hoisted.gateway.setCover.mockResolvedValue([null, { ok: true }]);
  chooseInViewerMenu(host, { value: "cover" });
  await foldersActor.settled();
  expect(hoisted.gateway.setCover).toHaveBeenCalledWith({ folderId: "f1" });
});

it("the tick goes back when the mark was not saved", async () => {
  const host = await viewerIn({ role: "creator" });
  hoisted.gateway.setCover.mockResolvedValue([new Error("disk full"), null]);
  const tick = coverItem(host);
  // As the menu does it before it says what was chosen.
  if (tick) tick.checked = true;
  chooseInViewerMenu(host, { value: "cover" });
  await foldersActor.settled();
  expect(folders.state()).toBe("couldNotChangeAlbum");
  await vi.waitFor(() => expect(coverItem(host)?.checked).toBe(false));
});
