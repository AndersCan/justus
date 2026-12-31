// @vitest-environment happy-dom
import type { Photo } from "@justus/core";
import { render } from "lit-html";
import { afterEach, describe, expect, test, vi } from "vite-plus/test";

import { folders } from "../machines/folders-machine";
import type { DownloadCard } from "../utils/download-card";
import { sizeSoFar } from "../utils/download-card";
import { downloadCardView } from "./download-card";

type Options = Parameters<typeof downloadCardView>[1];

function photo(id: string, extra: Partial<Photo> = {}): Photo {
  return { id, url: `${id}-full`, name: `${id}.jpg`, thumbUrl: `${id}-thumb`, ...extra } as Photo;
}

function video(): Photo {
  return photo("v1", { video: { durationMs: 42_000 } as NonNullable<Photo["video"]> });
}

const album: Options["album"] = { id: "a1", name: "Summer 2026", keepAll: undefined };

function mount(card: DownloadCard, options: Partial<Options> = {}): HTMLElement {
  const host = document.createElement("div");
  render(downloadCardView(card, { album, ...options } as Options), host);
  return host;
}

function root(host: HTMLElement): HTMLElement {
  const el = host.querySelector<HTMLElement>("[data-download-card]");
  if (el === null) throw new Error("no card");
  return el;
}

afterEach(() => {
  vi.restoreAllMocks();
  delete (window as { BareShell?: boolean }).BareShell;
});

describe("video", () => {
  const card: DownloadCard = {
    kind: "video",
    photo: video(),
    percent: 62,
    megabytes: "8.4",
    next: [photo("n1"), photo("n2")],
    left: 17,
    bytesHere: 118_000_000,
    bytes: 190_000_000,
  };

  test("the root names its kind and shows the name, the percent, and the picture", () => {
    const host = mount(card);
    expect(root(host).dataset.downloadCard).toBe("video");
    expect(root(host).classList.contains("ui-card")).toBe(true);
    expect(root(host).textContent).toContain("Video, 0:42");
    expect(root(host).textContent).toContain("62%");
    const img = host.querySelector<HTMLImageElement>("img");
    expect(img?.getAttribute("src")).toBe("v1-thumb");
    expect(img?.getAttribute("alt")).toBe("");
  });

  test("the bar is named by the same name and carries the percent", () => {
    const host = mount(card);
    const bar = host.querySelector("[role=progressbar]");
    expect(bar?.getAttribute("aria-label")).toBe("Video, 0:42");
    expect(bar?.getAttribute("aria-valuenow")).toBe("62");
    expect(bar?.getAttribute("aria-valuemax")).toBe("100");
  });

  test("the muted line has the size so far, and the speed at its end", () => {
    const host = mount(card);
    expect(root(host).textContent).toContain(sizeSoFar(118_000_000, 190_000_000));
    expect(root(host).textContent).toContain("8.4 MB/s");
  });

  test("no speed while the speed is not known", () => {
    const host = mount({ ...card, megabytes: undefined });
    expect(root(host).textContent).not.toContain("MB/s");
  });

  test("the hairline holds Next with its pictures and the count left", () => {
    const host = mount(card);
    const hairline = host.querySelector(".border-t");
    expect(hairline?.textContent).toContain("Next");
    expect(hairline?.textContent).toContain("17 left");
    expect(hairline?.querySelectorAll("img")).toHaveLength(2);
  });

  test("at most three pictures under Next", () => {
    const host = mount({ ...card, next: [photo("n1"), photo("n2"), photo("n3"), photo("n4")] });
    expect(host.querySelector(".border-t")?.querySelectorAll("img")).toHaveLength(3);
  });

  test("no next: the word and the pictures are left out, the count stays", () => {
    const host = mount({ ...card, next: [] });
    const hairline = host.querySelector(".border-t");
    expect(hairline?.textContent).not.toContain("Next");
    expect(hairline?.querySelectorAll("img")).toHaveLength(0);
    expect(hairline?.textContent).toContain("17 left");
  });

  test("a picture without a thumbnail is a box without an image", () => {
    const host = mount({ ...card, next: [], photo: { ...video(), thumbUrl: undefined } as Photo });
    expect(host.querySelector("img")).toBeNull();
    expect(host.querySelector(".bg-subtle")).not.toBeNull();
  });

  test("the card has no live region", () => {
    const host = mount(card);
    expect(host.querySelector("[aria-live], [role=status]")).toBeNull();
  });
});

describe("photos", () => {
  const card: DownloadCard = {
    kind: "photos",
    photo: photo("p1"),
    percent: 45,
    megabytes: "6.0",
    next: [photo("n1")],
    left: 34,
    saved: { here: 14, total: 31 },
  };

  test("the name is Photos and the muted line counts photos", () => {
    const host = mount(card);
    expect(root(host).dataset.downloadCard).toBe("photos");
    expect(root(host).textContent).toContain("Photos");
    expect(root(host).textContent).toContain("14 of 31 photos");
    expect(root(host).textContent).toContain("45%");
    expect(root(host).textContent).toContain("6.0 MB/s");
    expect(host.querySelector("[role=progressbar]")?.getAttribute("aria-label")).toBe("Photos");
  });
});

describe("waitingForWifi", () => {
  const card: DownloadCard = { kind: "waitingForWifi", left: 17, bytes: 195_000_000 };

  test("says it waits, with the count left", () => {
    const host = mount(card);
    expect(root(host).dataset.downloadCard).toBe("waitingForWifi");
    expect(root(host).textContent).toContain("Waiting for WiFi");
    expect(root(host).textContent).toContain("17 left · 195 MB");
  });

  test("the ghost button turns mobile data on and keeps skipsBigVideos", () => {
    const setKeepAll = vi.spyOn(folders, "setKeepAll").mockReturnValue(undefined);
    const host = mount(card, {
      album: {
        id: "a1",
        name: "Summer 2026",
        keepAll: { mobileData: false, skipsBigVideos: true },
      },
    });
    const button = host.querySelector<HTMLButtonElement>("button");
    expect(button?.classList.contains("ui-btn-ghost")).toBe(true);
    expect(button?.textContent).toContain("Use mobile data too");
    button?.click();
    expect(setKeepAll).toHaveBeenCalledWith(
      { folderId: "a1", isOn: true, mobileData: true, skipsBigVideos: true },
      "Summer 2026",
    );
  });

  test("without skipsBigVideos the button sends none", () => {
    const setKeepAll = vi.spyOn(folders, "setKeepAll").mockReturnValue(undefined);
    const host = mount(card);
    host.querySelector<HTMLButtonElement>("button")?.click();
    expect(setKeepAll).toHaveBeenCalledWith(
      { folderId: "a1", isOn: true, mobileData: true, skipsBigVideos: undefined },
      "Summer 2026",
    );
  });
});

describe("noSpace", () => {
  test("a hollow dot, out of space, and the count left", () => {
    const host = mount({ kind: "noSpace", left: 5 });
    expect(root(host).dataset.downloadCard).toBe("noSpace");
    expect(root(host).textContent).toContain("Out of space");
    expect(root(host).textContent).toContain("5 left. Free up space.");
    expect(host.querySelector(".ring-muted")).not.toBeNull();
  });
});

describe("nobodyConnected", () => {
  const saved = { here: 48, total: 50 };

  test("nobody at all: says nobody is connected right now", () => {
    const host = mount({ kind: "nobodyConnected", left: 2, isAlone: true, saved });
    expect(root(host).dataset.downloadCard).toBe("nobodyConnected");
    expect(root(host).textContent).toContain("Nobody connected right now");
    expect(root(host).textContent).toContain("Ask someone who has them to open Justus.");
  });

  test("one person has the rest: says who to ask", () => {
    const host = mount({ kind: "nobodyConnected", left: 2, isAlone: true, saved, askName: "Ada" });
    expect(root(host).textContent).toContain("2 left. Ask Ada to open Justus.");
  });

  test("others are there: the saved count instead", () => {
    const host = mount({ kind: "nobodyConnected", left: 2, isAlone: false, saved });
    expect(root(host).textContent).toContain("48 of 50 saved");
    expect(root(host).textContent).not.toContain("Nobody connected right now");
    expect(root(host).textContent).toContain("2 left. Ask someone");
  });
});

describe("saved", () => {
  test("everything here: a tick and the count, no legend outside the phone app", () => {
    const host = mount({ kind: "saved", saved: { here: 48, total: 48 }, left: 0 });
    expect(root(host).dataset.downloadCard).toBe("saved");
    expect(root(host).textContent).toContain("48 of 48 saved");
    expect(host.querySelector(".text-ok-fg")).not.toBeNull();
    expect(root(host).textContent).not.toContain("On this phone");
  });

  test("everything here in the phone app: the legend goes under the count", () => {
    (window as { BareShell?: boolean }).BareShell = true;
    const host = mount({ kind: "saved", saved: { here: 48, total: 48 }, left: 0 });
    expect(root(host).textContent).toContain("On this phone");
  });

  test("some left: a hollow dot and the count left, no tick", () => {
    const host = mount({ kind: "saved", saved: { here: 46, total: 48 }, left: 2 });
    expect(host.querySelector(".text-ok-fg")).toBeNull();
    expect(host.querySelector(".ring-muted")).not.toBeNull();
    expect(root(host).textContent).toContain("2 left");
  });
});

describe("leftOut", () => {
  const leftOutAlbum: Options["album"] = {
    id: "a1",
    name: "Summer 2026",
    keepAll: { mobileData: true, skipsBigVideos: true, videosFirst: true },
  };

  interface MountLeftOutOptions {
    leftOut: Options["leftOut"];
  }

  function mountLeftOut(card: DownloadCard | undefined, options: MountLeftOutOptions): HTMLElement {
    const host = document.createElement("div");
    render(downloadCardView(card, { album: leftOutAlbum, leftOut: options.leftOut }), host);
    return host;
  }

  test("alone: the line with the count, their size, and a Download button", () => {
    const host = mountLeftOut(undefined, { leftOut: { count: 3, bytes: 1_800_000_000 } });
    expect(root(host).dataset.downloadCard).toBe("leftOut");
    expect(root(host).textContent).toContain("3 videos over 100 MB not saved");
    expect(root(host).textContent).toContain("1.8 GB");
    const button = host.querySelector<HTMLButtonElement>("[data-download-left-out]");
    expect(button?.classList.contains("ui-btn-ghost")).toBe(true);
    expect(button?.textContent).toContain("Download");
  });

  test("one video: its size alone, with no total", () => {
    const host = mountLeftOut(undefined, { leftOut: { count: 1, bytes: 150_000_000 } });
    expect(root(host).textContent).toContain("1 video over 100 MB not saved");
    expect(root(host).textContent).toContain("150 MB");
  });

  test("all else saved: only the line, with no rule and no card", () => {
    const host = mountLeftOut(
      { kind: "saved", saved: { here: 2, total: 2 }, left: 0 },
      { leftOut: { count: 1, bytes: 150_000_000 } },
    );
    expect(root(host).dataset.downloadCard).toBe("leftOut");
    expect(root(host).textContent).not.toContain("2 of 2 saved");
    expect(host.querySelector(".border-t")).toBeNull();
  });

  test("another card stands first, and the line below a rule", () => {
    const host = mountLeftOut(
      { kind: "noSpace", left: 5 },
      { leftOut: { count: 1, bytes: 150_000_000 } },
    );
    expect(root(host).dataset.downloadCard).toBe("noSpace");
    expect(root(host).textContent).toContain("Out of space");
    expect(host.querySelector(".border-t")?.textContent).toContain("over 100 MB");
    expect(host.querySelector("[data-download-left-out]")).toBeNull();
  });

  test("the button turns the limit off and keeps mobile data and videos first", () => {
    const setKeepAll = vi.spyOn(folders, "setKeepAll").mockReturnValue(undefined);
    const host = mountLeftOut(undefined, { leftOut: { count: 3, bytes: 1_800_000_000 } });
    host.querySelector<HTMLButtonElement>("[data-download-left-out]")?.click();
    expect(setKeepAll).toHaveBeenCalledWith(
      { folderId: "a1", isOn: true, mobileData: true, videosFirst: true },
      "Summer 2026",
    );
  });

  test("the mobile data button keeps videos first", () => {
    const setKeepAll = vi.spyOn(folders, "setKeepAll").mockReturnValue(undefined);
    const host = mount(
      { kind: "waitingForWifi", left: 17, bytes: 195_000_000 },
      { album: leftOutAlbum },
    );
    host.querySelector<HTMLButtonElement>("button")?.click();
    expect(setKeepAll).toHaveBeenCalledWith(
      { folderId: "a1", isOn: true, mobileData: true, skipsBigVideos: true, videosFirst: true },
      "Summer 2026",
    );
  });
});
