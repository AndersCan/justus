// @vitest-environment happy-dom
import { html, render } from "lit-html";
import { afterEach, beforeEach, describe, expect, test, vi } from "vite-plus/test";
import type { PickedMediaItem } from "@justus/core";
import type { AddVideo } from "../add-video/create-add-video";
import { useAddVideo } from "../add-video/current-add-video";
import { fakeAddVideo, phoneClip, settle } from "../add-video/testing-add-video";
import { fakeBrowser } from "../add-video/testing-kill-marker";
import { copy } from "../copy/copy";
import { gateway } from "../gateway";
import { foldersActor } from "../machines/folders-machine";
import { photoAdd } from "../machines/photo-add-machine";
import { open } from "../machines/router-machine";
import { statusRegion } from "./announce";
import { albumAddButtons, albumAddRow, galleryView } from "./gallery";
import { pickerInput } from "./photo-picker";
import { toast } from "./toast";
import { followVideoRows } from "./video-add-changes";
import { addProgress } from "./add-progress";

vi.mock("./toast", () => ({ toast: vi.fn() }));
vi.mock("../gateway", () => ({
  bus: {},
  gateway: {
    list: vi.fn(),
    add: vi.fn(),
    upload: vi.fn(),
    remove: vi.fn(),
    media: { pickMedia: vi.fn() },
  },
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
  vi.spyOn(photoAdd, "addMany").mockImplementation(() => {});
});
afterEach(() => {
  render(null, host);
  host.remove();
  useAddVideo(undefined);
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

const addedPhotos = () => vi.mocked(photoAdd.addMany).mock.calls;

describe("videos in an album", () => {
  test("one pick of a photo, a video and a text: the photo and the video are added", async () => {
    const fake = start();
    render(pickerInput("summer"), host);
    choose(host.querySelector("input"), [video, photo, text]);
    expect(addedPhotos()).toEqual([[[{ kind: "file", file: photo }], "summer", "library"]]);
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

  test("a drop and a paste say how many files were left out", () => {
    open("/albums/summer");
    render(galleryView({ kind: "album", id: "summer" }) as never, host);
    drop([photo, text]);
    expect(paste([text]).defaultPrevented).toBe(true);
    expect(addedPhotos()).toHaveLength(1);
    expect(vi.mocked(toast).mock.calls.map(([message]) => message)).toEqual([
      "1 file not added. Only photos and videos can be added.",
      "Only photos and videos can be added",
    ]);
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
    const added = [[{ kind: "file", file: photo }], "summer", "library"];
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

describe("in an album on a phone", () => {
  const page = { folders: [summer], batch: null, busy: false, canAdd: true, status: null };
  const party: PickedMediaItem = { kind: "video", ...phoneClip("party") };
  const beach: PickedMediaItem = { kind: "photo", path: "/beach.jpg", name: "beach.jpg" };

  function drawAlbum(album: object) {
    const shown = { ...page, folders: [album] } as never;
    render(
      html`${albumAddButtons(shown, album as never)}${albumAddRow(shown, album as never)}`,
      host,
    );
    return host.querySelector("wa-button");
  }
  async function pickOnPhone(items: PickedMediaItem[]) {
    Object.defineProperty(window, "BareShell", { value: true, configurable: true });
    const fake = start();
    vi.mocked(gateway.media.pickMedia).mockResolvedValueOnce([null, { items }]);
    drawAlbum(summer)?.dispatchEvent(new Event("click"));
    await settle();
    return fake;
  }

  test("one button picks a video and a photo together, and the album gets both", async () => {
    const fake = await pickOnPhone([party, beach]);
    expect(addedPhotos()).toEqual([
      [[{ kind: "path", path: "/beach.jpg", name: "beach.jpg" }], "summer", "library"],
    ]);
    expect(fake.rows()).toMatchObject([{ id: "party", folderId: "summer", state: "shrinking" }]);
  });

  test("while the phone reads the pick, the page says so and the button waits", async () => {
    Object.defineProperty(window, "BareShell", { value: true, configurable: true });
    start();
    let answer: (items: PickedMediaItem[]) => void = () => {};
    vi.mocked(gateway.media.pickMedia).mockReturnValueOnce(
      new Promise((resolve) => {
        answer = (items) => resolve([null, { items }]);
      }),
    );
    const button = drawAlbum(summer);
    button?.dispatchEvent(new Event("click"));
    expect(host.textContent).toContain(copy("video_add.reading"));
    expect(button?.hasAttribute("disabled")).toBe(true);
    answer([]);
    await settle();
    expect(host.textContent).not.toContain(copy("video_add.reading"));
    expect(button?.hasAttribute("disabled")).toBe(false);
  });

  test("an album that became view-only still shows how its video ended", async () => {
    const fake = await pickOnPhone([party]);
    fake.addVideo.actor.send({ type: "ADD_RIGHT_LOST", payload: { folderId: "summer" } });
    drawAlbum({ ...summer, role: "reader" });
    expect(host.querySelector("[data-add-row]")?.textContent).toContain(
      copy("video_add.add_right_lost"),
    );
  });
});

describe("what is said and shown", () => {
  function show(addVideo: AddVideo) {
    useAddVideo(addVideo);
    followVideoRows(addVideo);
    render(html`${statusRegion()}${addProgress({ albums: [summer] })}`, host);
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
    expect(host.querySelector("[data-add-row] img")?.getAttribute("src")).toBe("data:party.jpg");
  });

  test("a video cut off when the app closed is named at the next start, and only then", async () => {
    const browser = fakeBrowser();
    const closed = browser.openPage();
    closed.marker.write([{ id: "old", name: "party.mp4", folderId: "summer" }]);
    closed.close();
    show(fakeAddVideo({ marker: browser.openPage().marker }).addVideo);
    await settle();
    const row = host.querySelector("[data-add-row]");
    expect(row?.textContent).toContain("party.mp4");
    expect(row?.textContent).toContain(copy("video_add.closed_while_adding"));
    expect(row?.querySelector(".ui-btn-primary")).toBeNull();
    show(fakeAddVideo({ marker: browser.openPage().marker }).addVideo);
    await settle();
    expect(host.querySelector("[data-add-row]")).toBeNull();
  });
});
