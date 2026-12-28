// @vitest-environment happy-dom
import { render } from "lit-html";
import { expect, test, vi } from "vite-plus/test";

const saveDeletedPhotos = vi.hoisted(() => vi.fn(async () => [null, { saved: 1, failed: 0 }]));
vi.mock("../../gateway", () => ({
  bus: {},
  gateway: { computers: { saveDeletedPhotos, saveDeleted: saveDeletedPhotos } },
}));

import { deletedPhotosActor } from "../../machines/deleted-photos/deleted-photos";
import { deletedPhotosRead } from "../../machines/deleted-photos/deleted-photos-machine";
import { deletedPhotosPart } from "./deleted-photos-part";

const endsAt = Date.now() + 1000;
const photos = [
  { id: "raw", name: "justus-2026-05-01.dng", album: "Garden", isVideo: false, endsAt },
  { id: "clip", album: "Garden", isVideo: true, endsAt },
];
render(deletedPhotosPart(), document.body);
deletedPhotosActor.send(deletedPhotosRead.create({ photos }));

function itemOf(id: string): HTMLElement {
  const item = document.querySelector<HTMLElement>(`[data-deleted-photo=${id}]`);
  if (item === null) throw new Error(`no item ${id}`);
  return item;
}

test("without a small picture, a photo is called a photo and a video a video, with its name", () => {
  const raw = itemOf("raw").textContent;
  expect(raw).toContain("Photo");
  expect(raw).toContain("justus-2026-05-01.dng");
  expect(raw).not.toContain("Video");
  expect(itemOf("clip").textContent).toContain("Video");
});

test("each Save says what it saves, and keeps focus once it is saved", async () => {
  const names = photos.map(({ id }) =>
    itemOf(id).querySelector("button")?.getAttribute("aria-label"),
  );
  expect(names).toEqual([
    "Save photo justus-2026-05-01.dng from Garden",
    "Save video 2 from Garden",
  ]);
  const save = itemOf("raw").querySelector("button");
  save?.focus();
  save?.click();
  expect(save?.disabled).toBe(false);
  await deletedPhotosActor.settled();
  await vi.waitFor(() => expect(itemOf("raw").textContent).toContain("Saved"));
  expect(document.activeElement).toBe(save);
  save?.click();
  expect(saveDeletedPhotos).toHaveBeenCalledTimes(1);
});
