// @vitest-environment happy-dom
import type { DownloadProgress, Photo, PhotoHolders } from "@justus/core";
import * as mantaqLit from "@mantaq/lit";
import { html, nothing, render } from "lit-html";
import { afterEach, beforeEach, describe, expect, test, vi } from "vite-plus/test";
import { copy } from "../copy/copy";
import { downloadProgress, PROGRESS_EXPIRY_MS } from "../machines/download-progress-machine";
import { foldersActor } from "../machines/folders-machine";
import { gateway } from "../gateway";
import { isOnMobileData } from "../network/this-network";
import { isKidMode } from "../kid-mode/kid-mode";
import { inNativeShell } from "./photo-picker";
import { downloadFirst, downloadFirstButton } from "./download-first";
import { photoTile } from "./gallery";
import { openLightbox } from "./lightbox";
import { toast } from "./toast";

vi.mock("@mantaq/lit", async (importOriginal) => {
  const real = await importOriginal<typeof mantaqLit>();
  return { ...real, watch: vi.fn(real.watch) };
});

vi.mock("../gateway", () => ({
  gateway: { downloadFirst: vi.fn(() => Promise.resolve([undefined, { ok: true }])) },
}));

vi.mock("../network/this-network", () => ({ isOnMobileData: vi.fn(() => false) }));

vi.mock("../kid-mode/kid-mode", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../kid-mode/kid-mode")>()),
  isKidMode: vi.fn(() => false),
}));

vi.mock("./photo-picker", () => ({ inNativeShell: vi.fn(() => false) }));

vi.mock("./toast", () => ({ toast: vi.fn() }));

vi.mock("./lightbox", () => ({ openLightbox: vi.fn() }));

const watchSpy = vi.mocked(mantaqLit.watch);
const backendDownloadFirst = vi.mocked(gateway.downloadFirst);
const toastSpy = vi.mocked(toast);

const inAlbum = {
  kind: "inAlbum",
  here: false,
  previewHere: false,
  others: [],
  quiet: [],
  unknown: [],
} as unknown as PhotoHolders;

function videoOf(over: Partial<Photo> = {}): Photo {
  return {
    id: "clip",
    url: "/full/clip",
    name: "clip.mp4",
    mime: "video/mp4",
    size: 190,
    addedAt: 1,
    member: { key: "ben", name: "Ben" },
    folderId: "summer",
    video: { codec: "h264", quality: "default", durationMs: 42_000, width: 1280, height: 720 },
    holders: inAlbum,
    ...over,
  } as Photo;
}

function progressOf(over: Partial<DownloadProgress> = {}): DownloadProgress {
  return {
    folderId: "summer",
    photoId: "clip",
    bytesHere: 118,
    bytes: 190,
    next: [],
    ...over,
  } as DownloadProgress;
}

type KeepAllStub = { mobileData: boolean; paused?: "mobileData" | "noSpace" };

/** Puts the album `summer` in the folders actor, with the given keepAll (or none). */
function albumWith(keepAll?: KeepAllStub): void {
  const snapshot = foldersActor.snapshot();
  const folders = [{ id: "summer", keepAll }];
  vi.spyOn(foldersActor, "snapshot").mockReturnValue({
    ...snapshot,
    context: { ...snapshot.context, folders },
  } as never);
}

/** Renders the button the way the tile does, in a `group relative` wrapper. */
function renderButton(photo: Photo): HTMLElement {
  const host = document.createElement("div");
  host.className = "group relative";
  document.body.append(host);
  render(html`${downloadFirstButton(photo)}`, host);
  return host;
}

function buttonOf(host: HTMLElement): HTMLButtonElement | undefined {
  return host.querySelector<HTMLButtonElement>("[data-download-first]") ?? undefined;
}

beforeEach(() => {
  vi.useFakeTimers();
  watchSpy.mockClear();
  backendDownloadFirst.mockClear();
  toastSpy.mockClear();
  document.body.innerHTML = "";
});

afterEach(() => {
  vi.advanceTimersByTime(PROGRESS_EXPIRY_MS + 1);
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("downloadFirstButton", () => {
  test("a photo has no button and makes no subscription", () => {
    expect(downloadFirstButton(videoOf({ video: undefined }))).toBe(nothing);
    expect(watchSpy).not.toHaveBeenCalled();
  });

  test("a video that is here has no button and makes no subscription", () => {
    const photo = videoOf({ holders: { ...inAlbum, here: true } as PhotoHolders });
    expect(downloadFirstButton(photo)).toBe(nothing);
    expect(watchSpy).not.toHaveBeenCalled();
  });

  test("an album not in foldersActor shows no button", () => {
    albumWith(undefined);
    vi.spyOn(foldersActor, "snapshot").mockReturnValue({
      ...foldersActor.snapshot(),
      context: { ...foldersActor.snapshot().context, folders: [] },
    } as never);
    expect(buttonOf(renderButton(videoOf()))).toBeUndefined();
  });

  test("an album without keepAll shows no button", () => {
    albumWith(undefined);
    expect(buttonOf(renderButton(videoOf()))).toBeUndefined();
  });

  test("the video that comes now, in an album that does not wait for WiFi, shows no button", () => {
    albumWith({ mobileData: false });
    downloadProgress.seen(progressOf());
    expect(buttonOf(renderButton(videoOf()))).toBeUndefined();
  });

  test("the video that comes now in an album waiting for WiFi shows the button", () => {
    albumWith({ mobileData: false, paused: "mobileData" });
    downloadProgress.seen(progressOf());
    expect(buttonOf(renderButton(videoOf()))).not.toBeUndefined();
  });

  test("the button is a 44 pixel square in the top right corner, with the focus ring", () => {
    albumWith({ mobileData: false });
    const button = buttonOf(renderButton(videoOf()));
    expect(button?.getAttribute("type")).toBe("button");
    expect(button?.classList.contains("size-11")).toBe(true);
    expect(button?.classList.contains("absolute")).toBe(true);
    expect(button?.classList.contains("top-0")).toBe(true);
    expect(button?.classList.contains("right-0")).toBe(true);
    expect(button?.classList.contains("bg-transparent")).toBe(true);
    expect(button?.classList.contains("group-has-[[data-pick-mark]]:hidden")).toBe(true);
    expect(button?.classList.contains("focus-visible:ring-2")).toBe(true);
    expect(button?.classList.contains("focus-visible:ring-accent/60")).toBe(true);
    expect(button?.classList.contains("focus-visible:ring-inset")).toBe(true);
  });

  test("the button is named with the video's name", () => {
    albumWith({ mobileData: false });
    const button = buttonOf(renderButton(videoOf()));
    expect(button?.getAttribute("aria-label")).toBe(
      copy("download.first_name", { name: "clip.mp4" }),
    );
  });

  test("a click on the button calls the backend with the album and the photo", () => {
    albumWith({ mobileData: false });
    const button = buttonOf(renderButton(videoOf()));
    button?.click();
    expect(backendDownloadFirst).toHaveBeenCalledWith({ folderId: "summer", photoId: "clip" });
  });
});

describe("downloadFirst", () => {
  test("the backend refuses -> the not-first toast", async () => {
    backendDownloadFirst.mockResolvedValueOnce([new Error("refused"), undefined] as never);
    await downloadFirst(
      videoOf({ holders: { ...inAlbum, others: [{ connected: true }] } as never }),
    );
    expect(toastSpy).toHaveBeenCalledWith(copy("download.not_first"));
  });

  test("on mobile data in the native shell, in an album that may not use it -> the WiFi toast", async () => {
    albumWith({ mobileData: false });
    vi.mocked(inNativeShell).mockReturnValue(true);
    vi.mocked(isOnMobileData).mockReturnValue(true);
    await downloadFirst(
      videoOf({ holders: { ...inAlbum, others: [{ connected: true }] } as never }),
    );
    expect(toastSpy).toHaveBeenCalledWith(copy("download.first_on_wifi"));
  });

  test("on mobile data in an album that may use it -> the plain toast", async () => {
    albumWith({ mobileData: true });
    vi.mocked(inNativeShell).mockReturnValue(true);
    vi.mocked(isOnMobileData).mockReturnValue(true);
    await downloadFirst(
      videoOf({ holders: { ...inAlbum, others: [{ connected: true }] } as never }),
    );
    expect(toastSpy).toHaveBeenCalledWith(copy("download.first"));
  });

  test("mobile data outside the native shell does not count -> the plain toast", async () => {
    albumWith({ mobileData: false });
    vi.mocked(inNativeShell).mockReturnValue(false);
    vi.mocked(isOnMobileData).mockReturnValue(true);
    await downloadFirst(
      videoOf({ holders: { ...inAlbum, others: [{ connected: true }] } as never }),
    );
    expect(toastSpy).toHaveBeenCalledWith(copy("download.first"));
  });

  test("the phone is out of space -> the space toast", async () => {
    albumWith({ mobileData: true, paused: "noSpace" });
    await downloadFirst(
      videoOf({ holders: { ...inAlbum, others: [{ connected: true }] } as never }),
    );
    expect(toastSpy).toHaveBeenCalledWith(copy("download.first_with_space"));
  });

  test("nobody who has it is connected -> the when-connected toast", async () => {
    albumWith({ mobileData: true });
    vi.mocked(inNativeShell).mockReturnValue(false);
    vi.mocked(isOnMobileData).mockReturnValue(false);
    await downloadFirst(
      videoOf({ holders: { ...inAlbum, others: [{ connected: false }] } as never }),
    );
    expect(toastSpy).toHaveBeenCalledWith(copy("download.first_when_connected"));
  });

  test("else -> the plain toast", async () => {
    albumWith({ mobileData: true });
    vi.mocked(inNativeShell).mockReturnValue(false);
    vi.mocked(isOnMobileData).mockReturnValue(false);
    await downloadFirst(
      videoOf({ holders: { ...inAlbum, others: [{ connected: true }] } as never }),
    );
    expect(toastSpy).toHaveBeenCalledWith(copy("download.first"));
  });
});

describe("the button beside the tile", () => {
  test("Kid mode has none, so a tap there opens the video", () => {
    albumWith({ mobileData: false });
    vi.mocked(isKidMode).mockReturnValueOnce(true);
    expect(buttonOf(renderButton(videoOf()))).toBeUndefined();
  });

  test("a click on the button does not open the lightbox", () => {
    albumWith({ mobileData: false });
    const photo = videoOf();
    const host = document.createElement("div");
    document.body.append(host);
    render(photoTile(photo, [photo], undefined, "album"), host);
    buttonOf(host)?.click();
    expect(openLightbox).not.toHaveBeenCalled();
  });

  test("a click on the figure does not call the backend", () => {
    albumWith({ mobileData: false });
    const photo = videoOf();
    const host = document.createElement("div");
    document.body.append(host);
    render(photoTile(photo, [photo], undefined, "album"), host);
    host.querySelector<HTMLElement>("figure")?.click();
    expect(backendDownloadFirst).not.toHaveBeenCalled();
  });
});
