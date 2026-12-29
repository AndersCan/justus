// @vitest-environment happy-dom
import { render } from "lit-html";
import { afterEach, beforeEach, expect, test, vi } from "vite-plus/test";
import { useAddVideo } from "../add-video/current-add-video";
import { fakeAddVideo, phoneClip, settle } from "../add-video/testing-add-video";
import { copy } from "../copy/copy";
import { foldersActor } from "../machines/folders-machine";
import { gallery, galleryActor } from "../machines/gallery-machine";
import { batchOf, photoAdd, photoAddActor } from "../machines/photo-add-machine";
import { open } from "../machines/router-machine";
import { addProgress } from "./add-progress";
import { galleryView } from "./gallery";
import { toast } from "./toast";

vi.mock("./toast", () => ({ toast: vi.fn() }));
const hoisted = vi.hoisted(() => ({
  gateway: { list: vi.fn(), add: vi.fn(), upload: vi.fn(), remove: vi.fn() },
}));
vi.mock("../gateway", () => ({ bus: {}, gateway: hoisted.gateway }));

const summer = { id: "summer", name: "Summer", role: "creator", members: 3 };
const beach = { kind: "path" as const, path: "/beach.jpg", name: "beach.jpg" };
const many = (n: number) =>
  Array.from({ length: n }, (_, i) => ({
    kind: "path" as const,
    path: `/p${i}.jpg`,
    name: `p${i}.jpg`,
  }));
const savedPhoto = (n: number) => ({
  id: `p${n}`,
  name: "beach.jpg",
  folderId: "summer",
  url: "u",
  thumbUrl: "t",
  addedAt: n,
});

/** The first `n` adds go in at once; the next one waits until `finishHeld` is called. */
let finishHeld: () => void = () => {};
function holdAfter(n: number) {
  let calls = 0;
  hoisted.gateway.add.mockImplementation(() => {
    calls += 1;
    if (calls <= n) return Promise.resolve([null, savedPhoto(calls)]);
    return new Promise((resolve) => {
      finishHeld = () => resolve([null, savedPhoto(calls)]);
    });
  });
  return { calls: () => calls, finish: () => finishHeld() };
}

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
afterEach(async () => {
  for (const folderId of ["summer", "winter"]) photoAdd.stop(folderId);
  finishHeld();
  await vi.waitFor(() =>
    expect(photoAddActor.snapshot().context.batches.some((b) => b.running)).toBe(false),
  );
  photoAdd.dismiss("summer");
  photoAdd.dismiss("winter");
  finishHeld = () => {};
  render(null, host);
  host.remove();
  useAddVideo(undefined);
  vi.restoreAllMocks();
});

const rows = () => [...host.querySelectorAll("[data-add-row]")].map((row) => row.textContent ?? "");
const dismissButtons = () =>
  [...host.querySelectorAll<HTMLButtonElement>("[data-add-row] button")].filter(
    ({ textContent }) => textContent.trim() === copy("gallery.dismiss"),
  );
const stopButton = (root: ParentNode = host) =>
  [...root.querySelectorAll<HTMLButtonElement>("button")].find(
    ({ textContent }) => textContent.trim() === copy("add_progress.stop"),
  );
/** The element whose own text is exactly this line. */
const leafWith = (text: string) =>
  [...host.querySelectorAll<HTMLElement>("*")].find(
    (el) => el.childElementCount === 0 && el.textContent.trim() === text,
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
  photoAdd.addMany([beach], "summer", "library");
  fake.addVideo.place({ folderId: "summer", items: [phoneClip("party")] });
  await vi.waitFor(() => expect(batchOf(photoAddActor.snapshot(), "summer")?.running).toBe(false));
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
  expect(batchOf(photoAddActor.snapshot(), "summer")).toBeUndefined();
});

test("photos alone leave no row behind once they are in", async () => {
  useAddVideo(fakeAddVideo().addVideo);
  await openAlbum();
  hoisted.gateway.add.mockResolvedValue([
    null,
    { id: "q", name: "beach.jpg", folderId: "summer", url: "u", thumbUrl: "t", addedAt: 1 },
  ]);
  photoAdd.addMany([beach], "summer", "library");
  expect(rows()).toHaveLength(1);
  await vi.waitFor(() => expect(batchOf(photoAddActor.snapshot(), "summer")).toBeUndefined());
  await settle();
  expect(rows()).toEqual([]);
});

test("a photo that fails keeps its own Retry beside the video that goes on", async () => {
  const fake = fakeAddVideo();
  useAddVideo(fake.addVideo);
  await openAlbum();
  hoisted.gateway.add.mockResolvedValueOnce([{ message: "boom" }, null]);
  photoAdd.addMany([beach], "summer", "library");
  fake.addVideo.place({ folderId: "summer", items: [phoneClip("party")] });
  await vi.waitFor(() => expect(host.querySelector('[role="alert"]')).not.toBeNull());
  expect(host.querySelector('[role="alert"]')?.textContent).toContain("beach.jpg");
  expect(host.textContent).toContain(copy("gallery.adding", { current: 2, total: 2 }));
  const retry = vi.spyOn(photoAdd, "retryFailed").mockImplementation(() => {});
  host.querySelector<HTMLButtonElement>('[data-add-row="photos"] .ui-btn-primary')?.click();
  expect(retry).toHaveBeenCalledTimes(1);
});

test("while photos go in: one card with the count, bar, leave line and Stop, and no second count", async () => {
  await openAlbum();
  holdAfter(15);
  photoAdd.addMany(many(40), "summer", "library");
  await vi.waitFor(() => expect(batchOf(photoAddActor.snapshot(), "summer")?.done).toBe(15));
  await settle();

  const title = copy("gallery.adding", { current: 16, total: 40 });
  expect(host.textContent.split(title)).toHaveLength(2);
  const bar = host.querySelector('[role="progressbar"]');
  expect(bar?.getAttribute("aria-valuenow")).toBe("15");
  expect(bar?.getAttribute("aria-valuemax")).toBe("40");
  expect(host.textContent).toContain(copy("gallery.you_can_leave_this_page"));
  expect(stopButton()).toBeDefined();
  expect(leafWith(title)?.closest('[role="status"], [role="alert"]')).toBeNull();
});

test("Stop ends the batch after the photo in flight, and Stop is gone meanwhile", async () => {
  await openAlbum();
  const held = holdAfter(2);
  photoAdd.addMany(many(40), "summer", "library");
  await vi.waitFor(() => expect(held.calls()).toBe(3));
  await settle();

  stopButton()?.click();
  await settle();
  expect(stopButton()).toBeUndefined();
  expect(batchOf(photoAddActor.snapshot(), "summer")?.running).toBe(true);

  held.finish();
  // A batch with nothing left to show is dropped when it ends, so "gone" also means not running.
  await vi.waitFor(() =>
    expect(batchOf(photoAddActor.snapshot(), "summer")?.running ?? false).toBe(false),
  );
  expect(held.calls()).toBe(3);
});

test("an album whose photos wait behind another's shows the waiting text and Stop, and no bar", async () => {
  await openAlbum();
  holdAfter(0);
  photoAdd.addMany(many(3), "summer", "library");
  photoAdd.addMany([beach], "winter", "library");
  const waiting = document.createElement("div");
  document.body.append(waiting);
  render(addProgress({ albums: [{ id: "winter", name: "Winter" }] }) as never, waiting);
  await vi.waitFor(() =>
    expect(waiting.textContent).toContain(
      copy("add_progress.waiting_for_album", { album: "Summer" }),
    ),
  );
  await settle();

  expect(waiting.textContent).toContain(copy("add_progress.photos", { count: 1 }));
  expect(stopButton(waiting)).toBeDefined();
  expect(waiting.querySelector('[role="progressbar"]')).toBeNull();
  waiting.remove();
});

test("a batch that ended with a failure says how many photos, not that it still adds", async () => {
  await openAlbum();
  hoisted.gateway.add.mockResolvedValue([{ message: "boom" }, null]);
  photoAdd.addMany(many(6), "summer", "library");
  await vi.waitFor(() => expect(host.querySelector('[role="alert"]')).not.toBeNull());
  await settle();
  expect(leafWith(copy("add_progress.photos", { count: 6 }))).toBeDefined();
  expect(leafWith(copy("gallery.adding", { current: 6, total: 6 }))).toBeUndefined();
});

test("Stop keeps the keyboard in the page: the focus goes to the add button", async () => {
  await openAlbum();
  const held = holdAfter(2);
  photoAdd.addMany(many(40), "summer", "library");
  await vi.waitFor(() => expect(held.calls()).toBe(3));
  await settle();
  const stop = stopButton();
  stop?.focus();
  stop?.click();
  await vi.waitFor(() =>
    expect(document.activeElement?.closest("[data-add-photos]")).not.toBeNull(),
  );
});

function retryButton() {
  return host.querySelector(`button[aria-label="${copy("error_banner.retry")}"]`);
}

test("an empty file is refused with a reason, and without Retry", async () => {
  render(addProgress({ albums: [summer] }), host);
  photoAdd.addMany([{ kind: "file", file: new File([], "empty.jpg") }], "summer", "library");
  await vi.waitFor(() => expect(host.textContent).toContain("empty.jpg"));
  expect(host.textContent).toContain("1 file not added. Justus can't open it.");
  expect(retryButton()).toBeNull();
  expect(hoisted.gateway.upload).not.toHaveBeenCalled();
});

test("Retry stays while one of the failed photos can still go in", async () => {
  const refused = Object.assign(new Error("no"), { code: "justus.photos/original-not-a-photo" });
  hoisted.gateway.add
    .mockResolvedValueOnce([refused, null])
    .mockResolvedValueOnce([new Error("timed out"), null]);
  render(addProgress({ albums: [summer] }), host);
  photoAdd.addMany(many(2), "summer", "library");
  await vi.waitFor(() => expect(host.textContent).toContain("p0.jpg"));
  expect(retryButton()).not.toBeNull();
});
