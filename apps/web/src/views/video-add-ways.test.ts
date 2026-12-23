// @vitest-environment happy-dom
import { html, render } from "lit-html";
import { afterEach, beforeEach, describe, expect, test, vi } from "vite-plus/test";
import type { AddVideo } from "../add-video/create-add-video";
import { useAddVideo } from "../add-video/current-add-video";
import { fakeAddVideo, phoneClip, settle } from "../add-video/testing-add-video";
import { fakeBrowser } from "../add-video/testing-kill-marker";
import { copy } from "../copy/copy";
import { foldersActor } from "../machines/folders-machine";
import { gallery } from "../machines/gallery-machine";
import { pickedPhotos, pickedPhotosActor } from "../machines/picked-photos-machine";
import { open } from "../machines/router-machine";
import { statusRegion } from "./announce";
import { galleryView, photosAddRow } from "./gallery";
import { pickedPhotosInput, pickerInput } from "./photo-picker";
import { addPickedTo, albumSheet } from "./share-to-album";
import { toast } from "./toast";
import { followVideoRows } from "./video-add-changes";
import { videoAddRows } from "./video-add-rows";

vi.mock("./toast", () => ({ toast: vi.fn() }));
vi.mock("../gateway", () => ({
  bus: {},
  gateway: { list: vi.fn(), add: vi.fn(), upload: vi.fn(), remove: vi.fn() },
}));

const summer = { id: "summer", name: "Summer", role: "creator", members: 3 };
const photo = new File(["p"], "beach.png", { type: "image/png" });
const video = new File(["v"], "party.mp4", { type: "video/mp4" });
const text = new File(["t"], "notes.txt", { type: "text/plain" });

let host: HTMLElement;
beforeEach(() => {
  host = document.createElement("div");
  document.body.append(host);
  const { context, ...snapshot } = foldersActor.snapshot();
  vi.spyOn(foldersActor, "snapshot").mockReturnValue({
    ...snapshot,
    context: { ...context, folders: [summer] },
  } as never);
  vi.spyOn(gallery, "addMany").mockImplementation(() => {});
});
afterEach(() => {
  render(null, host);
  host.remove();
  useAddVideo(undefined);
  pickedPhotos.cancel();
  Reflect.deleteProperty(window, "BareShell");
  vi.restoreAllMocks();
  vi.mocked(toast).mockClear();
});

function start() {
  const fake = fakeAddVideo();
  useAddVideo(fake.addVideo);
  return fake;
}

function choose(input: HTMLInputElement | null, files: File[]) {
  if (!input) throw new Error("there is no file input");
  Object.defineProperty(input, "files", { value: files, configurable: true });
  input.dispatchEvent(new Event("change"));
}

function drop(files: File[]) {
  const event = new Event("drop", { bubbles: true, cancelable: true });
  Object.defineProperty(event, "dataTransfer", { value: { types: ["Files"], files } });
  host.querySelector("[data-drop-overlay]")?.parentElement?.dispatchEvent(event);
}

function paste(files: File[]) {
  const event = new Event("paste", { bubbles: true, cancelable: true });
  Object.defineProperty(event, "clipboardData", { value: { files } });
  document.body.dispatchEvent(event);
  return event;
}

const addedPhotos = () => vi.mocked(gallery.addMany).mock.calls;

describe("videos in an album", () => {
  test("one pick of a photo, a video and a text: the photo and the video are added", async () => {
    const fake = start();
    render(pickerInput("summer"), host);
    choose(host.querySelector("input"), [video, photo, text]);
    expect(addedPhotos()).toEqual([[[{ kind: "file", file: photo }], "summer"]]);
    await settle();
    expect(fake.lines()).toEqual(["party.mp4 shrinking"]);
  });

  test("a drop and a paste take videos like photos", async () => {
    const fake = start();
    open("/albums/summer");
    render(galleryView({ kind: "album", id: "summer" }) as never, host);
    drop([photo, video]);
    await settle();
    expect(addedPhotos()).toHaveLength(1);
    expect(paste([video]).defaultPrevented).toBe(true);
    await settle();
    expect(fake.lines()).toEqual(["party.mp4 shrinking", "party.mp4 waiting"]);
  });

  test("where videos cannot be added, a dropped video is refused once, with what to do instead", () => {
    render(galleryView({ kind: "album", id: "summer" }) as never, host);
    drop([video]);
    const refusals = vi.mocked(toast).mock.calls.map(([message]) => message);
    expect(refusals).toEqual([copy("video_add.not_on_this_computer")]);
  });

  test("where videos cannot be added, a mixed pick, drop and paste still add the photo", () => {
    open("/albums/summer");
    render(html`${pickerInput("summer")}${galleryView({ kind: "album", id: "summer" })}`, host);
    const added = [[{ kind: "file", file: photo }], "summer"];
    choose(host.querySelector("input"), [video, photo]);
    expect(addedPhotos()).toEqual([added]);
    drop([video, photo]);
    expect(addedPhotos()).toEqual([added, added]);
    paste([video, photo]);
    expect(addedPhotos()).toEqual([added, added, added]);
    const refusal = copy("video_add.not_on_this_computer");
    const refusals = vi.mocked(toast).mock.calls.map(([message]) => message);
    expect(refusals).toEqual([refusal, refusal, refusal]);
  });
});

describe("videos picked before an album", () => {
  test("a photo and a video: the sheet names both, and the chosen album gets both", async () => {
    const fake = start();
    render(html`${pickedPhotosInput(pickedPhotos.picked)}${albumSheet()}`, host);
    choose(host.querySelector("input"), [photo, video]);
    await settle();
    expect(host.querySelector("h3")?.textContent).toBe(
      copy("share_to_album.add_photos_and_videos_to", { count: 1, videos: 1 }),
    );
    addPickedTo("summer");
    await settle();
    expect(addedPhotos()).toEqual([[[{ kind: "file", file: photo }], "summer"]]);
    expect(fake.lines()).toEqual(["party.mp4 shrinking"]);
    expect(pickedPhotosActor.snapshot().path[0]).toBe("noPickedPhotos");
  });

  describe("on a phone", () => {
    const page = { folders: [summer], batch: null, busy: false, settled: true } as never;

    async function pickOnPhone() {
      Object.defineProperty(window, "BareShell", { value: true, configurable: true });
      const fake = start();
      fake.offer([phoneClip("party")]);
      render(html`${photosAddRow(page)}${albumSheet()}`, host);
      const button = [...host.querySelectorAll("button")].find(
        ({ textContent }) => textContent.trim() === copy("video_add.add_videos"),
      );
      button?.click();
      await settle();
      expect(host.querySelector("h3")?.textContent).toBe(
        copy("share_to_album.add_videos_to", { videos: 1 }),
      );
      return fake;
    }

    test("Add videos opens the phone's picker, then asks for the album", async () => {
      const fake = await pickOnPhone();
      expect(fake.lines()).toEqual([]);
      addPickedTo("summer");
      await settle();
      expect(fake.rows()).toMatchObject([{ id: "party", folderId: "summer", state: "shrinking" }]);
      expect(addedPhotos()).toEqual([]);
    });

    test("photos picked while the videos are read: the sheet holds both", async () => {
      const photos = [{ kind: "file", file: photo } as const];
      pickedPhotos.picked(photos);
      pickedPhotos.picked([], { videos: { items: [phoneClip("party")] } });
      expect(pickedPhotosActor.snapshot().context).toMatchObject({
        photos,
        videos: { items: [{ id: "party" }] },
      });
    });

    test("an album that became view-only still shows how its video ended", async () => {
      const fake = await pickOnPhone();
      addPickedTo("summer");
      await settle();
      fake.addVideo.actor.send({ type: "ADD_RIGHT_LOST", payload: { folderId: "summer" } });
      const folders = [
        { ...summer, role: "reader" },
        { ...summer, id: "trip" },
      ];
      render(photosAddRow({ folders, batch: null, busy: false, settled: true } as never), host);
      expect(host.querySelector("[data-video-row]")?.textContent).toContain(
        copy("video_add.add_right_lost"),
      );
    });

    test("Not now deletes what the phone prepared", async () => {
      const fake = await pickOnPhone();
      host.querySelector<HTMLElement>("[data-dismiss]")?.click();
      await settle();
      expect(fake.events).toEqual(["release party"]);
      expect(host.querySelector("h3")).toBeNull();
    });
  });
});

describe("what is said and shown", () => {
  function show(addVideo: AddVideo) {
    useAddVideo(addVideo);
    followVideoRows(addVideo);
    render(html`${statusRegion()}${videoAddRows(["summer"])}`, host);
  }
  const said = () => host.querySelector("[role=status]")?.textContent?.trim();

  test("the start and the end are spoken, the percent is not", async () => {
    const fake = fakeAddVideo();
    show(fake.addVideo);
    await fake.pick("summer", [phoneClip("party")]);
    const started = copy("video_add.adding_name", { name: phoneClip("party").name });
    await vi.waitFor(() => expect(said()).toBe(started));
    fake.report({ id: "party", percent: 40 });
    await settle();
    expect(host.querySelector("[aria-valuenow='40']")).not.toBeNull();
    expect(said()).toBe(started);
    await fake.finishOne();
    const state = copy("video_add.added");
    await vi.waitFor(() =>
      expect(said()).toBe(copy("video_add.name_state", { name: phoneClip("party").name, state })),
    );
    expect(host.querySelector("[data-video-row] img")?.getAttribute("src")).toBe("data:party.jpg");
  });

  test("a video cut off when the app closed is named at the next start, and only then", async () => {
    const browser = fakeBrowser();
    const closed = browser.openPage();
    closed.marker.write([{ id: "old", name: "party.mp4", folderId: "summer" }]);
    closed.close();
    show(fakeAddVideo({ marker: browser.openPage().marker }).addVideo);
    await settle();
    const row = host.querySelector("[data-video-row]");
    expect(row?.textContent).toContain("party.mp4");
    expect(row?.textContent).toContain(copy("video_add.closed_while_adding"));
    expect(row?.querySelector(".ui-btn-primary")).toBeNull();
    show(fakeAddVideo({ marker: browser.openPage().marker }).addVideo);
    await settle();
    expect(host.querySelector("[data-video-row]")).toBeNull();
  });
});
