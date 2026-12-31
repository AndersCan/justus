// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";
import type { FolderSummary, HolderMember, KeepAll, Photo, SyncStatus } from "@justus/core";
import { render } from "lit-html";

vi.mock("../gateway", () => ({
  gateway: {
    seen: {
      read: vi.fn(async () => [null, { seen: { version: 1, known: {} } }]),
      write: vi.fn(async () => [null, {}]),
    },
  },
}));

const { albumHeader, photoTile } = await import("./gallery");
const { downloadProgress } = await import("../machines/download-progress-machine");
const { downloadSpeed } = await import("../machines/download-speed-machine");

interface PhotoOptions {
  size?: number;
  isHere?: boolean;
  isVideo?: boolean;
  isBenHere?: boolean;
}

function photo(id: string, options: PhotoOptions = {}): Photo {
  const { size = 1, isHere = false, isVideo = false, isBenHere = true } = options;
  const ben: HolderMember = { key: "kb", name: "Ben", connected: isBenHere };
  const none = { quiet: [], unsure: [], waiting: [], previews: [], former: [], left: [] };
  return {
    id,
    folderId: "f1",
    name: id,
    url: "u",
    thumbUrl: `thumb-${id}`,
    size,
    member: { key: "kb", name: "Ben" },
    holders: { kind: "inAlbum", here: isHere, previewHere: true, others: [ben], ...none },
    ...(isVideo ? { video: { durationMs: 42_000 } } : {}),
  } as unknown as Photo;
}

interface DrawOptions {
  id?: string;
  keepAll?: KeepAll | undefined;
  isBenHere?: boolean;
}

let root = document.createElement("div");

function draw(photos: Photo[], options: DrawOptions = {}): void {
  const { id = "f1", isBenHere = true } = options;
  const keepAll = "keepAll" in options ? options.keepAll : { mobileData: false };
  const album = { id, name: "Trip", role: "member", members: 3, keepAll } as FolderSummary;
  const members = [
    { key: "ka", name: "Ada", connected: true },
    { key: "kb", name: "Ben", connected: isBenHere },
    { key: "kc", name: "Cleo", connected: true },
  ];
  const status = { folder: album, members } as unknown as SyncStatus;
  render(albumHeader({ status, folders: [album], requests: [], photos } as never, album), root);
}

/** The card's kind, or undefined without a card. */
function shown(): string | undefined {
  return root.querySelector<HTMLElement>("[data-download-card]")?.dataset.downloadCard;
}

const words = () => root.querySelector("[data-download-card]")?.textContent?.replace(/\s+/g, " ");

function comes(photoId: string, bytesHere: number): void {
  downloadProgress.seen({ folderId: "f1", photoId, bytesHere, bytes: 200_000_000, next: ["cake"] });
}

beforeEach(() => {
  vi.useFakeTimers();
  root = document.createElement("div");
  document.body.replaceChildren(root);
});
afterEach(() => {
  vi.advanceTimersByTime(60 * 60_000);
  vi.useRealTimers();
});

describe("the download card on the album page", () => {
  const videos = [
    photo("beach", { isVideo: true }),
    photo("cake", { isVideo: true }),
    photo("lake", { isHere: true }),
  ];

  it("follows the video that comes, then the next one, without the page being drawn again", () => {
    draw(videos);
    expect(shown()).toBeUndefined();
    downloadSpeed.seen({ folderId: "f1", bytesPerSecond: 8_400_000, isDone: false });
    comes("beach", 50_000_000);
    expect(words()).toContain("25%");
    comes("beach", 150_000_000);
    expect(words()).toContain("75%");
    expect(words()).toContain("150 of 200 MB");
    expect(words()).toContain("8.4 MB/s");
    expect(words()).toContain("2 left");
    expect(root.querySelector("[data-speed]")).toBeNull();
    comes("cake", 2_000_000);
    expect(words()).toContain("1%");
  });

  it("counts the photos while photos come", () => {
    draw([photo("beach"), photo("lake", { isHere: true }), photo("cake", { isVideo: true })]);
    comes("beach", 1);
    expect(shown()).toBe("photos");
    expect(words()).toContain("1 of 2 photos");
  });

  it("waits for WiFi", () => {
    draw(videos, { keepAll: { mobileData: false, paused: "mobileData" } });
    expect(shown()).toBe("waitingForWifi");
  });

  it("says that nobody who has the rest is connected", () => {
    const away = [photo("beach", { isBenHere: false }), photo("lake", { isHere: true })];
    draw(away, { isBenHere: false });
    expect(shown()).toBe("nobodyConnected");
    expect(words()).toContain("1 of 2 saved");
  });

  it("says that all is saved to somebody who saw it come, without a speed, until the next visit", () => {
    const all = videos.map(({ id }) => photo(id, { isHere: true }));
    draw(all);
    expect(shown()).toBeUndefined();
    draw(videos);
    comes("beach", 1);
    downloadSpeed.seen({ folderId: "f1", bytesPerSecond: 8_400_000, isDone: true });
    draw(all);
    expect(words()).toContain("3 of 3 saved");
    expect(root.textContent).not.toContain("MB/s");
    draw([], { id: "f2" });
    draw(all);
    expect(shown()).toBeUndefined();
  });

  describe("with big videos left out", () => {
    const keepAll: KeepAll = { mobileData: false, skipsBigVideos: true };
    const big = photo("party", { isVideo: true, size: 600_000_000 });
    const lake = photo("lake", { isHere: true });

    it("says how many and how big on every visit", () => {
      draw([big, lake], { keepAll });
      expect(shown()).toBe("leftOut");
      expect(words()).toContain("1 video over 100 MB not saved");
      expect(words()).toContain("600 MB");
      expect(words()).not.toContain("1 of 1 saved");
    });

    it("shows the one that was put first as it comes", () => {
      const other = photo("trip", { isVideo: true, size: 110_000_000 });
      draw([big, other, lake], { keepAll });
      expect(words()).toContain("2 videos over 100 MB not saved");
      comes("party", 50_000_000);
      expect(shown()).toBe("video");
      expect(words()).toContain("1 left");
      expect(words()).toContain("1 video over 100 MB not saved");
      expect(words()).toContain("110 MB");
    });

    it("has no card once they are here", () => {
      draw([photo("party", { isVideo: true, size: 600_000_000, isHere: true }), lake], { keepAll });
      expect(shown()).toBeUndefined();
    });
  });

  it("is not there without Download all", () => {
    draw(videos, { keepAll: undefined });
    comes("beach", 1);
    expect(shown()).toBeUndefined();
  });
});

it("a tile's ring follows its video while the tile stays the same element", () => {
  const video = photo("beach", { isVideo: true });
  render(photoTile(video, [video], undefined, "album"), root);
  const tile = root.querySelector("[data-photo-tile]");
  const mark = () => root.querySelector<HTMLElement>("[data-download-mark]")?.dataset.downloadMark;
  expect([mark(), tile?.getAttribute("aria-description")]).toEqual(["notHere", "Not downloaded"]);
  comes("beach", 100_000_000);
  expect([mark(), tile?.getAttribute("aria-description")]).toEqual(["coming", "Downloading, 50%"]);
  expect(root.querySelector("[data-photo-tile]")).toBe(tile);
});
