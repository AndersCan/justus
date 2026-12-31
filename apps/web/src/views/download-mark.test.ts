// @vitest-environment happy-dom
import type { DownloadProgress, Photo, PhotoHolders } from "@justus/core";
import * as mantaqLit from "@mantaq/lit";
import { html, nothing, render } from "lit-html";
import { afterEach, beforeEach, describe, expect, test, vi } from "vite-plus/test";
import { downloadMark, downloadMarkSpoken } from "./download-mark";
import { foldersActor } from "../machines/folders-machine";
import { downloadProgress, PROGRESS_EXPIRY_MS } from "../machines/download-progress-machine";

vi.mock("@mantaq/lit", async (importOriginal) => {
  const real = await importOriginal<typeof import("@mantaq/lit")>();
  return { ...real, watch: vi.fn(real.watch) };
});

const watchSpy = vi.mocked(mantaqLit.watch);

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

/** Renders a tile the way the gallery does: its spoken name and its mark. */
function renderTile(photo: Photo): HTMLElement {
  const host = document.createElement("figure");
  document.body.append(host);
  render(
    html`<figure class="group relative" aria-description=${downloadMarkSpoken(photo)}>
      ${downloadMark(photo)}
    </figure>`,
    host,
  );
  return host;
}

function markOf(tile: HTMLElement): HTMLElement | undefined {
  return tile.querySelector<HTMLElement>("[data-download-mark]") ?? undefined;
}

beforeEach(() => {
  vi.useFakeTimers();
  watchSpy.mockClear();
  document.body.innerHTML = "";
});

afterEach(() => {
  // Expires whatever the test pushed, so the next test starts with nothing coming.
  vi.advanceTimersByTime(PROGRESS_EXPIRY_MS + 1);
  vi.useRealTimers();
});

describe("downloadMark", () => {
  test("a photo has no mark and makes no subscription", () => {
    const photo = videoOf({ video: undefined });
    expect(downloadMark(photo)).toBe(nothing);
    expect(watchSpy).not.toHaveBeenCalled();
  });

  test("a video that is here has no mark and makes no subscription", () => {
    const photo = videoOf({ holders: { ...inAlbum, here: true } as PhotoHolders });
    expect(downloadMark(photo)).toBe(nothing);
    expect(watchSpy).not.toHaveBeenCalled();
  });

  test("a video this phone added is here, so it has no mark", () => {
    const photo = videoOf({ mine: true, original: undefined, holders: undefined });
    expect(downloadMark(photo)).toBe(nothing);
    expect(watchSpy).not.toHaveBeenCalled();
  });

  test("holders undefined or removed -> no mark and no subscription", () => {
    expect(downloadMark(videoOf({ holders: undefined }))).toBe(nothing);
    const removed = { kind: "removed", here: false } as unknown as PhotoHolders;
    expect(downloadMark(videoOf({ holders: removed }))).toBe(nothing);
    expect(watchSpy).not.toHaveBeenCalled();
  });

  test("a video not here shows the arrow in a size-7 circle", () => {
    const mark = markOf(renderTile(videoOf()));
    expect(mark?.dataset.downloadMark).toBe("notHere");
    expect(mark?.classList.contains("size-7")).toBe(true);
    expect(mark?.querySelector("svg path")).not.toBeNull();
    expect(mark?.querySelector("circle")).toBeNull();
  });

  test("the mark is aria-hidden, lets taps through and hides under a pick mark", () => {
    const mark = markOf(renderTile(videoOf()));
    expect(mark?.getAttribute("aria-hidden")).toBe("true");
    expect(mark?.classList.contains("pointer-events-none")).toBe(true);
    expect(mark?.classList.contains("group-has-[[data-pick-mark]]:hidden")).toBe(true);
  });

  test("the video that comes now shows a size-10 ring with its percent and no % sign", () => {
    downloadProgress.seen(progressOf());
    const mark = markOf(renderTile(videoOf()));
    expect(mark?.dataset.downloadMark).toBe("coming");
    expect(mark?.classList.contains("size-10")).toBe(true);
    expect(mark?.querySelector("span.tabular-nums")?.textContent).toBe("62");
    expect(mark?.textContent?.includes("%")).toBe(false);
    expect(mark?.querySelector("circle[pathLength]")).not.toBeNull();
  });

  test("a push for another video leaves the arrow", () => {
    const tile = renderTile(videoOf());
    downloadProgress.seen(progressOf({ photoId: "other" }));
    const mark = markOf(tile);
    expect(mark?.dataset.downloadMark).toBe("notHere");
    expect(mark?.classList.contains("size-7")).toBe(true);
  });

  test("no ring while the album waits for WiFi, though the last push is fresh", () => {
    const { context, ...rest } = foldersActor.snapshot();
    const album = { id: "summer", keepAll: { mobileData: false, paused: "mobileData" } };
    const snapshot = { ...rest, context: { ...context, folders: [album] } };
    vi.spyOn(foldersActor, "snapshot").mockReturnValue(snapshot as never);
    downloadProgress.seen(progressOf());
    const tile = renderTile(videoOf());
    expect(markOf(tile)?.dataset.downloadMark).toBe("notHere");
    expect(tile.querySelector("figure")?.getAttribute("aria-description")).toBe("Not downloaded");
    vi.restoreAllMocks();
  });

  test("a push for the same photo id in another album leaves the arrow", () => {
    const tile = renderTile(videoOf());
    downloadProgress.seen(progressOf({ folderId: "winter" }));
    expect(markOf(tile)?.dataset.downloadMark).toBe("notHere");
  });
});

describe("downloadMarkSpoken", () => {
  test("no mark -> nothing for a photo, a held video, and unknown holders", () => {
    expect(downloadMarkSpoken(videoOf({ video: undefined }))).toBe(nothing);
    expect(
      downloadMarkSpoken(videoOf({ holders: { ...inAlbum, here: true } as PhotoHolders })),
    ).toBe(nothing);
    expect(downloadMarkSpoken(videoOf({ holders: undefined }))).toBe(nothing);
  });

  test("a video not here is read as not downloaded", () => {
    const tile = renderTile(videoOf());
    expect(tile.querySelector("figure")?.getAttribute("aria-description")).toBe("Not downloaded");
  });

  test("the video that comes now is read with its percent", () => {
    downloadProgress.seen(progressOf());
    const tile = renderTile(videoOf());
    expect(tile.querySelector("figure")?.getAttribute("aria-description")).toBe("Downloading, 62%");
  });

  test("a push for another video reads the tile as not downloaded", () => {
    const tile = renderTile(videoOf());
    downloadProgress.seen(progressOf({ photoId: "other" }));
    expect(tile.querySelector("figure")?.getAttribute("aria-description")).toBe("Not downloaded");
  });
});
