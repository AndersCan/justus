// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, test, vi } from "vite-plus/test";
import { render } from "lit-html";
import {
  addPicked,
  addableAlbum,
  pickedPhotosInput,
  pickerInput,
  pickPhotos,
  startAdd,
} from "./photo-picker";
import { useAddVideo } from "../add-video/current-add-video";
import { fakeAddVideo, phoneClip, settle } from "../add-video/testing-add-video";
import { copy } from "../copy/copy";
import { foldersActor } from "../machines/folders-machine";
import { syncActor } from "../machines/sync-machine";
import { gallery, galleryActor } from "../machines/gallery-machine";
import { toast } from "./toast";

vi.mock("./toast", () => ({ toast: vi.fn() }));
const hoisted = vi.hoisted(() => ({
  gateway: {
    list: vi.fn(),
    add: vi.fn(),
    upload: vi.fn(),
    media: { pickMedia: vi.fn(), capture: vi.fn() },
  },
}));
vi.mock("../gateway", () => ({ gateway: hoisted.gateway }));

afterEach(() => vi.restoreAllMocks());

describe("pickerInput", () => {
  test("a pick adds the images to the album and tells the page once", () => {
    const addMany = vi.spyOn(gallery, "addMany").mockImplementation(() => {});
    const onAdding = vi.fn();
    const host = document.createElement("div");
    render(pickerInput("f1", onAdding), host);
    const input = host.querySelector("input")!;
    const file = new File(["x"], "a.png", { type: "image/png" });
    Object.defineProperty(input, "files", { value: [file], configurable: true });
    input.dispatchEvent(new Event("change"));
    expect(addMany).toHaveBeenCalledWith([{ kind: "file", file }], "f1");
    expect(onAdding).toHaveBeenCalledTimes(1);
  });

  test("no images: nothing is added and the page is not told", () => {
    const addMany = vi.spyOn(gallery, "addMany").mockImplementation(() => {});
    addMany.mockClear();
    const onAdding = vi.fn();
    const host = document.createElement("div");
    render(pickerInput("f1", onAdding), host);
    const input = host.querySelector("input")!;
    Object.defineProperty(input, "files", {
      value: [new File(["x"], "a.txt", { type: "text/plain" })],
      configurable: true,
    });
    input.dispatchEvent(new Event("change"));
    expect(addMany).not.toHaveBeenCalled();
    expect(onAdding).not.toHaveBeenCalled();
  });
});

describe("addPicked", () => {
  const source = [{ kind: "path" as const, path: "/a.jpg", name: "a.jpg" }];

  test("while a batch runs it says so and adds nothing", () => {
    const addMany = vi.spyOn(gallery, "addMany").mockImplementation(() => {});
    const snapshot = galleryActor.snapshot();
    vi.spyOn(galleryActor, "snapshot").mockReturnValue({
      ...snapshot,
      context: { ...snapshot.context, batch: { running: true } },
    } as never);
    expect(addPicked("f1", source, "library")).toBe(false);
    expect(toast).toHaveBeenCalledWith("Still adding. Try again in a moment");
    expect(addMany).not.toHaveBeenCalled();
  });

  test("otherwise it starts the batch", () => {
    const addMany = vi.spyOn(gallery, "addMany").mockImplementation(() => {});
    expect(addPicked("f1", source, "library")).toBe(true);
    expect(addMany).toHaveBeenCalledWith(source, "f1");
  });
});

describe("startAdd with the camera", () => {
  let addMany: ReturnType<typeof vi.spyOn>;
  const onAdding = vi.fn();
  beforeEach(() => {
    addMany = vi.spyOn(gallery, "addMany").mockImplementation(() => {});
    onAdding.mockClear();
    vi.mocked(toast).mockClear();
  });

  async function shoot(answer: [Error | undefined, object | undefined]) {
    hoisted.gateway.media.capture.mockResolvedValueOnce(answer);
    await startAdd("f1", "camera", onAdding);
  }

  test("the photo taken goes into the album, and the page is told", async () => {
    await shoot([undefined, { path: "/shot.jpg", name: "shot.jpg" }]);
    const shot = { kind: "path", path: "/shot.jpg", name: "shot.jpg" };
    expect(addMany).toHaveBeenCalledWith([shot], "f1");
    expect(onAdding).toHaveBeenCalledTimes(1);
    expect(toast).not.toHaveBeenCalled();
  });

  test.each(["Capture cancelled", "CANCELLED"])(
    "closing the camera (%s) says nothing",
    async (reason) => {
      await shoot([new Error(reason), undefined]);
      expect(toast).not.toHaveBeenCalled();
      expect(addMany).not.toHaveBeenCalled();
      expect(onAdding).not.toHaveBeenCalled();
    },
  );

  test.each([
    [
      "a photo the phone can't get ready",
      new Error("Could not prepare the photo"),
      "Couldn't add the photo. Try again.",
    ],
    ["a camera that fails", new Error("Camera unavailable"), "Couldn't use the camera. Try again?"],
    ["an answer with no photo in it", undefined, "Couldn't use the camera. Try again?"],
  ])("%s: one toast says so and nothing is added", async (_what, failure, text) => {
    await shoot([failure, undefined]);
    expect(vi.mocked(toast).mock.calls).toEqual([[text]]);
    expect(addMany).not.toHaveBeenCalled();
    expect(onAdding).not.toHaveBeenCalled();
  });
});

describe("startAdd in the native shell", () => {
  afterEach(() => {
    (window as { BareShell?: boolean }).BareShell = false;
  });

  test("a pick tells the page; a closed picker adds nothing, says nothing", async () => {
    (window as { BareShell?: boolean }).BareShell = true;
    const addMany = vi.spyOn(gallery, "addMany").mockImplementation(() => {});
    vi.spyOn(foldersActor, "snapshot").mockReturnValue({
      context: { folders: [{ id: "f1", name: "Trip", role: "creator", members: 1 }] },
    } as never);
    const onAdding = vi.fn();
    hoisted.gateway.media.pickMedia.mockResolvedValueOnce([
      undefined,
      { items: [{ kind: "photo", path: "/a.jpg", name: "a.jpg" }] },
    ]);
    await startAdd("f1", "library", onAdding);
    expect(addMany).toHaveBeenCalledTimes(1);
    expect(onAdding).toHaveBeenCalledTimes(1);

    hoisted.gateway.media.pickMedia.mockResolvedValueOnce([undefined, { items: [] }]);
    vi.mocked(toast).mockClear();
    await startAdd("f1", "library", onAdding);
    expect(onAdding).toHaveBeenCalledTimes(1);
    expect(toast).not.toHaveBeenCalled();
  });

  test.each([
    [1, () => "1 photo or video couldn't be added"],
    [3, () => "3 photos or videos couldn't be added"],
  ])("%i left out by the phone: one toast says so", async (skipped, text) => {
    (window as { BareShell?: boolean }).BareShell = true;
    vi.spyOn(gallery, "addMany").mockImplementation(() => {});
    vi.spyOn(foldersActor, "snapshot").mockReturnValue({
      context: { folders: [{ id: "f1", name: "Trip", role: "creator", members: 1 }] },
    } as never);
    hoisted.gateway.media.pickMedia.mockResolvedValueOnce([
      undefined,
      { items: [{ kind: "photo", path: "/a.jpg", name: "a.jpg" }], skipped },
    ]);
    vi.mocked(toast).mockClear();
    await startAdd("f1", "library");
    expect(toast).toHaveBeenCalledTimes(1);
    expect(toast).toHaveBeenCalledWith(text(), { duration: 10_000 });
  });

  test("nothing left out: no toast", async () => {
    (window as { BareShell?: boolean }).BareShell = true;
    vi.spyOn(gallery, "addMany").mockImplementation(() => {});
    vi.spyOn(foldersActor, "snapshot").mockReturnValue({
      context: { folders: [{ id: "f1", name: "Trip", role: "creator", members: 1 }] },
    } as never);
    hoisted.gateway.media.pickMedia.mockResolvedValueOnce([
      undefined,
      { items: [{ kind: "photo", path: "/a.jpg", name: "a.jpg" }] },
    ]);
    vi.mocked(toast).mockClear();
    await startAdd("f1", "library");
    expect(toast).not.toHaveBeenCalled();
  });

  test("photos still going in: the picker stays closed, and a toast says why", async () => {
    (window as { BareShell?: boolean }).BareShell = true;
    const addMany = vi.spyOn(gallery, "addMany").mockImplementation(() => {});
    vi.spyOn(foldersActor, "snapshot").mockReturnValue({
      context: { folders: [{ id: "f1", name: "Trip", role: "creator", members: 1 }] },
    } as never);
    const real = galleryActor.snapshot();
    vi.spyOn(galleryActor, "snapshot").mockReturnValue({
      ...real,
      context: { ...real.context, batch: { running: true } },
    } as never);
    const onAdding = vi.fn();
    hoisted.gateway.media.pickMedia.mockClear();
    await startAdd("f1", "library", onAdding);
    expect(hoisted.gateway.media.pickMedia).not.toHaveBeenCalled();
    expect(toast).toHaveBeenCalledWith(copy("gallery.still_adding_the_last_photos"));
    expect(addMany).not.toHaveBeenCalled();
    expect(onAdding).not.toHaveBeenCalled();
  });
});

describe("what one pick on a phone can end in", () => {
  beforeEach(() => {
    (window as { BareShell?: boolean }).BareShell = true;
    vi.mocked(toast).mockClear();
    vi.spyOn(foldersActor, "snapshot").mockReturnValue({
      context: { folders: [{ id: "f1", name: "Trip", role: "creator", members: 1 }] },
    } as never);
  });
  afterEach(() => {
    (window as { BareShell?: boolean }).BareShell = false;
    useAddVideo(undefined);
  });
  const photo = { kind: "photo", path: "/a.jpg", name: "a.jpg" };

  test("photos and videos go in together, and the page is told once", async () => {
    const addMany = vi.spyOn(gallery, "addMany").mockImplementation(() => {});
    const fake = fakeAddVideo();
    useAddVideo(fake.addVideo);
    const onAdding = vi.fn();
    const video = { kind: "video", ...phoneClip("party") };
    hoisted.gateway.media.pickMedia.mockResolvedValueOnce([null, { items: [video, photo] }]);
    await startAdd("f1", "library", onAdding);
    await settle();
    expect(addMany).toHaveBeenCalledWith([{ kind: "path", path: "/a.jpg", name: "a.jpg" }], "f1");
    expect(fake.rows()).toMatchObject([{ id: "party", folderId: "f1" }]);
    expect(onAdding).toHaveBeenCalledTimes(1);
  });

  test("a video that is too long says so in its row, and the photo still goes in", async () => {
    const addMany = vi.spyOn(gallery, "addMany").mockImplementation(() => {});
    const fake = fakeAddVideo();
    useAddVideo(fake.addVideo);
    const video = { kind: "video", id: "long", name: "long.mov", error: "too-long" };
    hoisted.gateway.media.pickMedia.mockResolvedValueOnce([null, { items: [photo, video] }]);
    await startAdd("f1");
    await settle();
    expect(addMany).toHaveBeenCalledTimes(1);
    expect(fake.rows()).toMatchObject([{ id: "long", state: "notAdded", reason: "tooLong" }]);
  });

  test.each([true, false])(
    "videos can be added: %s, and the picker shows them or not",
    async (can) => {
      if (can) useAddVideo(fakeAddVideo().addVideo);
      hoisted.gateway.media.pickMedia.mockResolvedValueOnce([null, { items: [] }]);
      await startAdd("f1");
      expect(hoisted.gateway.media.pickMedia).toHaveBeenLastCalledWith(
        expect.objectContaining({ limit: 50, photosOnly: !can }),
      );
      expect(toast).not.toHaveBeenCalled();
    },
  );

  test.each([
    ["the picker did not open", [new Error("host"), null], "gallery.couldn_t_open_your_photos"],
    ["the phone failed", [null, { error: "failed" }], "gallery.couldn_t_open_your_photos"],
    ["an earlier pick is read", [null, { error: "busy" }], "gallery.still_adding_the_last_photos"],
  ] as const)("%s: a toast says so", async (_name, answer, id) => {
    hoisted.gateway.media.pickMedia.mockResolvedValueOnce(answer);
    await startAdd("f1");
    expect(vi.mocked(toast).mock.calls).toEqual([[copy(id)]]);
  });

  test("more than one pick can hold: one toast says how many were left out, with the photos that failed", async () => {
    vi.spyOn(gallery, "addMany").mockImplementation(() => {});
    hoisted.gateway.media.pickMedia.mockResolvedValueOnce([
      null,
      { items: [photo], skipped: 2, leftOut: 3 },
    ]);
    await startAdd("f1");
    const [[said]] = vi.mocked(toast).mock.calls;
    expect(vi.mocked(toast)).toHaveBeenCalledTimes(1);
    expect(said).toBe(
      "2 photos or videos couldn't be added. You can pick 50 at a time. 3 were left out",
    );
  });
});

describe("addableAlbum on a pending album", () => {
  test("names the person who invited you when the Admin is not known", () => {
    vi.spyOn(foldersActor, "snapshot").mockReturnValue({
      context: { folders: [{ id: "f1", name: "Trip", role: "reader", pending: true, members: 2 }] },
    } as never);
    expect(addableAlbum("f1")).toBeNull();
    expect(toast).toHaveBeenCalledWith(
      "You can add photos and videos to “Trip” once the person who invited you accepts you",
    );
  });
});

describe("addableAlbum on a pending album whose Admin is known", () => {
  test("names the Admin from this album's member list", () => {
    vi.spyOn(foldersActor, "snapshot").mockReturnValue({
      context: { folders: [{ id: "f1", name: "Trip", role: "reader", pending: true, members: 2 }] },
    } as never);
    vi.spyOn(syncActor, "snapshot").mockReturnValue({
      context: { status: { folder: { id: "f1" }, members: [{ name: "Ada", admin: true }] } },
    } as never);
    expect(addableAlbum("f1")).toBeNull();
    expect(toast).toHaveBeenCalledWith(
      "You can add photos and videos to “Trip” once Ada accepts you",
    );
  });
});

describe("pickPhotos", () => {
  afterEach(() => {
    (window as { BareShell?: boolean }).BareShell = false;
  });

  test("native: the host's items arrive once, in picked order; a closed picker says nothing", async () => {
    (window as { BareShell?: boolean }).BareShell = true;
    const onPicked = vi.fn();
    hoisted.gateway.media.pickMedia.mockResolvedValueOnce([
      undefined,
      {
        items: [
          { kind: "photo", path: "/b.jpg", name: "b.jpg" },
          { kind: "photo", path: "/a.jpg", name: "a.jpg" },
        ],
      },
    ]);
    await pickPhotos(onPicked);
    expect(onPicked).toHaveBeenCalledTimes(1);
    expect(onPicked).toHaveBeenCalledWith([
      { kind: "path", path: "/b.jpg", name: "b.jpg" },
      { kind: "path", path: "/a.jpg", name: "a.jpg" },
    ]);

    hoisted.gateway.media.pickMedia.mockResolvedValueOnce([undefined, { items: [] }]);
    vi.mocked(toast).mockClear();
    await pickPhotos(onPicked);
    expect(onPicked).toHaveBeenCalledTimes(1);
    expect(toast).not.toHaveBeenCalled();
  });

  test("browser: it opens the file chooser; the files arrive in the order chosen", async () => {
    const onPicked = vi.fn();
    const host = document.createElement("div");
    render(pickedPhotosInput(onPicked), host);
    const input = host.querySelector("input")!;
    const click = vi.spyOn(input, "click");
    await pickPhotos(onPicked);
    expect(click).toHaveBeenCalledTimes(1);
    const two = new File(["x"], "2.png", { type: "image/png" });
    const one = new File(["x"], "1.png", { type: "image/png" });
    Object.defineProperty(input, "files", { value: [two, one], configurable: true });
    input.dispatchEvent(new Event("change"));
    expect(onPicked).toHaveBeenCalledWith([
      { kind: "file", file: two },
      { kind: "file", file: one },
    ]);
  });

  test("browser: no image says so and picks nothing", () => {
    const onPicked = vi.fn();
    vi.mocked(toast).mockClear();
    const host = document.createElement("div");
    render(pickedPhotosInput(onPicked), host);
    const input = host.querySelector("input")!;
    Object.defineProperty(input, "files", {
      value: [new File(["x"], "a.txt", { type: "text/plain" })],
      configurable: true,
    });
    input.dispatchEvent(new Event("change"));
    expect(onPicked).not.toHaveBeenCalled();
    expect(toast).toHaveBeenCalledWith(copy("gallery.only_photos_can_be_added"));
  });
});
