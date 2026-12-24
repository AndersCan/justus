// @vitest-environment happy-dom
import { render } from "lit-html";
import { afterEach, beforeEach, expect, test, vi } from "vite-plus/test";
import { useAddVideo } from "../add-video/current-add-video";
import { fakeAddVideo, phoneClip, settle } from "../add-video/testing-add-video";
import { copy } from "../copy/copy";
import { foldersActor } from "../machines/folders-machine";
import { gallery, galleryActor } from "../machines/gallery-machine";
import { open } from "../machines/router-machine";
import { galleryView } from "./gallery";
import { toast } from "./toast";

vi.mock("./toast", () => ({ toast: vi.fn() }));
const hoisted = vi.hoisted(() => ({
  gateway: { list: vi.fn(), add: vi.fn(), upload: vi.fn(), remove: vi.fn() },
}));
vi.mock("../gateway", () => ({ bus: {}, gateway: hoisted.gateway }));

const summer = { id: "summer", name: "Summer", role: "creator", members: 3 };
const beach = { kind: "path" as const, path: "/beach.jpg", name: "beach.jpg" };

let host: HTMLElement;
beforeEach(() => {
  host = document.createElement("div");
  document.body.append(host);
  const { context, ...snapshot } = foldersActor.snapshot();
  vi.spyOn(foldersActor, "snapshot").mockReturnValue({
    ...snapshot,
    context: { ...context, folders: [summer] },
  } as never);
});
afterEach(() => {
  render(null, host);
  host.remove();
  gallery.dismissBatch();
  useAddVideo(undefined);
  vi.restoreAllMocks();
});

const rows = () => [...host.querySelectorAll("[data-add-row]")].map((row) => row.textContent ?? "");
const dismissButtons = () =>
  [...host.querySelectorAll<HTMLButtonElement>("[data-add-row] button")].filter(
    ({ textContent }) => textContent.trim() === copy("gallery.dismiss"),
  );

async function openAlbum() {
  hoisted.gateway.list.mockResolvedValue([null, { photos: [] }]);
  gallery.load();
  await vi.waitFor(() => expect(galleryActor.snapshot().path[0]).toBe("showingPhotos"));
  open("/albums/summer");
  render(galleryView({ kind: "album", id: "summer" }) as never, host);
}

test("a photo and a video of one pick: one count to the end, and one Dismiss closes both", async () => {
  const fake = fakeAddVideo();
  useAddVideo(fake.addVideo);
  await openAlbum();
  hoisted.gateway.add.mockResolvedValue([
    null,
    { id: "p", name: "beach.jpg", folderId: "summer", url: "u", thumbUrl: "t", addedAt: 1 },
  ]);
  gallery.addMany([beach], "summer");
  fake.addVideo.place({ folderId: "summer", items: [phoneClip("party")] });
  await vi.waitFor(() => expect(galleryActor.snapshot().context.batch?.running).toBe(false));
  await settle();

  expect(host.textContent).toContain(copy("gallery.adding", { current: 2, total: 2 }));
  const photosRow = host.querySelector('[data-add-row="photos"]');
  const lines = [...(photosRow?.querySelectorAll("p") ?? [])].map((line) => line.textContent);
  expect(lines).toEqual([copy("add_photos.added_a_photo_to", { album: "Summer" })]);
  expect(rows()).toHaveLength(2);
  expect(toast).not.toHaveBeenCalled();

  await fake.finishOne();
  await settle();
  const [dismiss, ...others] = dismissButtons();
  expect(others).toEqual([]);
  dismiss?.click();
  await settle();
  expect(rows()).toEqual([]);
  expect(galleryActor.snapshot().context.batch).toBeNull();
});

test("photos alone leave no row behind once they are in", async () => {
  useAddVideo(fakeAddVideo().addVideo);
  await openAlbum();
  hoisted.gateway.add.mockResolvedValue([
    null,
    { id: "q", name: "beach.jpg", folderId: "summer", url: "u", thumbUrl: "t", addedAt: 1 },
  ]);
  gallery.addMany([beach], "summer");
  expect(rows()).toHaveLength(1);
  await vi.waitFor(() => expect(galleryActor.snapshot().context.batch).toBeNull());
  await settle();
  expect(rows()).toEqual([]);
});

test("a photo that fails keeps its own Retry beside the video that goes on", async () => {
  const fake = fakeAddVideo();
  useAddVideo(fake.addVideo);
  await openAlbum();
  hoisted.gateway.add.mockResolvedValueOnce([{ message: "boom" }, null]);
  gallery.addMany([beach], "summer");
  fake.addVideo.place({ folderId: "summer", items: [phoneClip("party")] });
  await vi.waitFor(() => expect(host.querySelector('[role="alert"]')).not.toBeNull());
  expect(host.querySelector('[role="alert"]')?.textContent).toContain("beach.jpg");
  expect(host.textContent).toContain(copy("gallery.adding", { current: 2, total: 2 }));
  const retry = vi.spyOn(gallery, "retryFailed").mockImplementation(() => {});
  host.querySelector<HTMLButtonElement>('[data-add-row="photos"] .ui-btn-primary')?.click();
  expect(retry).toHaveBeenCalledTimes(1);
});
