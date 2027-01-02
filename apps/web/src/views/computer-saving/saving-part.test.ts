// @vitest-environment happy-dom
import type { ComputerSaving, DownloadProgress, Photo } from "@justus/core";
import { html, render } from "lit-html";
import { describe, expect, test } from "vite-plus/test";

import { copy } from "../../copy/copy";
import { ownComputersActor, savingFileActor } from "../../machines/own-computer/own-computers";
import { computersRead } from "../../machines/own-computer/own-computers-machine";
import {
  albumSpeedSeen,
  type SavingFileContext,
} from "../../machines/computer-saving/saving-file-machine";
import { fileRow, savingBar, savingHint, savingPart } from "./saving-part";

type FileOptions = Parameters<typeof fileRow>[1];

/** Renders a template into a host of its own. */
function mount(value: unknown): HTMLElement {
  const host = document.createElement("div");
  render(value, host);
  return host;
}

function root(host: HTMLElement, selector: string): HTMLElement {
  const found = host.querySelector<HTMLElement>(selector);
  if (found === null) throw new Error(`no ${selector}`);
  return found;
}

const VIDEO: NonNullable<Photo["video"]> = {
  codec: "avc1",
  durationMs: 42_000,
  width: 1920,
  height: 1080,
  quality: "default",
};

function photo(id: string, extra: Partial<Photo> = {}): Photo {
  return {
    id,
    folderId: "a1",
    url: `${id}-full`,
    name: `${id}.jpg`,
    mime: "image/jpeg",
    size: 1,
    addedAt: 1,
    member: { key: "ben", name: "Ben" },
    ...extra,
  };
}

const ALBUM: FileOptions["folders"][number] = { id: "a1", name: "Summer 2026" };

function progress(extra: Partial<DownloadProgress> = {}): DownloadProgress & { at: number } {
  return {
    folderId: "a1",
    photoId: "p1",
    bytesHere: 62,
    bytes: 100,
    next: [],
    at: 0,
    ...extra,
  };
}

function context(file?: DownloadProgress & { at: number }): SavingFileContext {
  return file === undefined ? { speeds: {} } : { file, speeds: {} };
}

function saving(extra: Partial<ComputerSaving> = {}): ComputerSaving {
  return { albums: 2, albumsLeft: 0, photos: 10, photosLeft: 0, isPhoneConnected: true, ...extra };
}

describe("savingBar", () => {
  test("the bar is a progress bar called by the label, with the saved and the total", () => {
    const host = mount(
      savingBar({ saved: 6, total: 10 }, { label: "Saving albums", speed: undefined }),
    );
    const bar = root(host, '[role="progressbar"]');
    expect(bar.getAttribute("aria-label")).toBe("Saving albums");
    expect(bar.getAttribute("aria-valuenow")).toBe("6");
    expect(bar.getAttribute("aria-valuemax")).toBe("10");
  });

  test("the row says how many are saved of all, in muted text", () => {
    const host = mount(savingBar({ saved: 6, total: 10 }, { label: "x", speed: undefined }));
    const words = root(host, ".text-muted");
    expect(words.textContent).toBe(copy("gallery.saved_count", { here: 6, total: 10 }));
  });

  test("the speed sits at the other end of the row, in text-fg", () => {
    const host = mount(savingBar({ saved: 6, total: 10 }, { label: "x", speed: html`8.4 MB/s` }));
    expect(root(host, "[data-saving-bar] .text-fg").textContent).toContain("8.4 MB/s");
  });

  test("without a speed the row has nothing at the other end", () => {
    const host = mount(savingBar({ saved: 6, total: 10 }, { label: "x", speed: undefined }));
    expect(host.querySelector(".text-fg")).toBeNull();
  });

  test("the root has the data attribute and the small tabular text", () => {
    const host = mount(savingBar({ saved: 1, total: 2 }, { label: "x", speed: undefined }));
    const found = root(host, "[data-saving-bar]");
    expect(found.classList.contains("text-xs")).toBe(true);
    expect(found.classList.contains("tabular-nums")).toBe(true);
  });
});

describe("fileRow", () => {
  test("without a file there is nothing", () => {
    const host = mount(fileRow(context(), { photos: [], folders: [ALBUM] }));
    expect(host.querySelector("[data-saving-file]")).toBeNull();
    expect(host.textContent).toBe("");
  });

  test("a photo with a thumbnail shows it in an empty-alt square", () => {
    const host = mount(
      fileRow(context(progress()), {
        photos: [photo("p1", { thumbUrl: "p1-thumb" })],
        folders: [ALBUM],
      }),
    );
    const img = root(host, "img");
    expect(img.getAttribute("src")).toBe("p1-thumb");
    expect(img.getAttribute("alt")).toBe("");
  });

  test("without a thumbnail the square is empty", () => {
    const host = mount(fileRow(context(progress()), { photos: [photo("p1")], folders: [ALBUM] }));
    expect(host.querySelector("img")).toBeNull();
    expect(root(host, '[aria-hidden="true"]').childElementCount).toBe(0);
  });

  test("a video shows its title with the length, and the percent at the end", () => {
    const host = mount(
      fileRow(context(progress()), {
        photos: [photo("p1", { video: VIDEO })],
        folders: [ALBUM],
      }),
    );
    expect(host.textContent).toContain(copy("download.video", { length: "0:42" }));
    expect(host.textContent).toContain(copy("download.percent", { percent: 62 }));
  });

  test("a listed photo that is not a video is titled as a photo, with no percent", () => {
    const host = mount(fileRow(context(progress()), { photos: [photo("p1")], folders: [ALBUM] }));
    expect(host.textContent).toContain(copy("deleted_photos.photo"));
    expect(host.textContent).not.toContain("%");
  });

  test("a photo not listed yet has no title and no percent, but its album's name", () => {
    const host = mount(fileRow(context(progress()), { photos: [], folders: [ALBUM] }));
    expect(host.textContent).not.toContain(copy("deleted_photos.photo"));
    expect(host.textContent).not.toContain("%");
    expect(host.textContent).toContain("Summer 2026");
  });

  test("the album's name is in muted text under the title", () => {
    const host = mount(fileRow(context(progress()), { photos: [photo("p1")], folders: [ALBUM] }));
    expect(root(host, ".text-muted").textContent).toBe("Summer 2026");
  });

  test("with neither the photo nor the album known there is nothing", () => {
    const host = mount(fileRow(context(progress()), { photos: [], folders: [] }));
    expect(host.querySelector("[data-saving-file]")).toBeNull();
    expect(host.textContent).toBe("");
  });

  test("the root has the data attribute", () => {
    const host = mount(fileRow(context(progress()), { photos: [photo("p1")], folders: [ALBUM] }));
    expect(root(host, "[data-saving-file]").dataset.savingFile).toBe("");
  });
});

describe("savingHint", () => {
  test("a full computer is told what to do, in warning text", () => {
    const host = mount(savingHint({ isFull: true }));
    const found = root(host, "p");
    expect(found.classList.contains("text-warn-fg")).toBe(true);
    expect(found.textContent).toBe(
      copy("own_computers.is_full", { here: copy("storage.this_phone") }),
    );
  });

  test("on a full computer of its own the text says this computer", () => {
    const before = ownComputersActor.snapshot().context.summary;
    ownComputersActor.send(computersRead.create({ summary: { isComputer: true, computers: [] } }));
    try {
      const host = mount(savingHint({ isFull: true }));
      expect(root(host, "p").textContent).toBe(
        copy("own_computers.is_full", { here: copy("storage.this_computer") }),
      );
    } finally {
      ownComputersActor.send(
        computersRead.create({ summary: before ?? { isComputer: false, computers: [] } }),
      );
    }
  });

  test("otherwise the person is told to keep the phone open, in muted text", () => {
    const host = mount(savingHint({}));
    const found = root(host, "p");
    expect(found.classList.contains("text-muted")).toBe(true);
    expect(found.textContent).toBe(copy("own_computers.keep_phone_open"));
  });
});

describe("savingPart", () => {
  test("without any album there is nothing", () => {
    const host = mount(savingPart(saving({ albums: 0, photos: 0 })));
    expect(host.querySelector("section")).toBeNull();
    expect(host.textContent).toBe("");
  });

  test("done and connected with nothing left out: one line in green with a check", () => {
    const host = mount(savingPart(saving()));
    const section = root(host, "section");
    expect(section.dataset.computerSaving).toBe("done");
    const line = root(host, "p");
    expect(line.classList.contains("text-ok-fg")).toBe(true);
    expect(line.classList.contains("font-medium")).toBe(true);
    expect(line.querySelector("svg")).not.toBeNull();
    expect(line.textContent?.trim()).toBe(copy("own_computers.has_everything_here"));
  });

  test("done while the phone is away: one muted line, without the check", () => {
    const host = mount(savingPart(saving({ isPhoneConnected: false })));
    const line = root(host, "p");
    expect(line.classList.contains("text-muted")).toBe(true);
    expect(line.querySelector("svg")).toBeNull();
    expect(line.textContent?.trim()).toBe(copy("own_computers.had_everything_here"));
  });

  test("done with some left out: no green check, the line says what is left out", () => {
    const host = mount(savingPart(saving({ notKept: 2 })));
    const line = root(host, "p");
    expect(line.classList.contains("text-ok-fg")).toBe(false);
    expect(line.querySelector("svg")).toBeNull();
    expect(line.textContent?.trim()).toBe(
      copy("own_computers.has_everything_except_here", { n: 2 }),
    );
  });

  test("done with an album switched off: no green check, the line says what is left out", () => {
    const host = mount(savingPart(saving({ albumsOff: 1 })));
    const line = root(host, "p");
    expect(line.classList.contains("text-ok-fg")).toBe(false);
    expect(line.querySelector("svg")).toBeNull();
    expect(line.textContent?.trim()).toBe(copy("own_computers.has_all_but_albums", { n: 1 }));
  });

  test("while saving: a heading, and the bar of the saved photos", () => {
    const host = mount(savingPart(saving({ photosLeft: 4 })));
    const section = root(host, "section");
    expect(section.dataset.computerSaving).toBe("saving");
    const heading = root(host, "h2");
    expect(heading.textContent).toBe(copy("own_computers.saving_albums"));
    expect(heading.classList.contains("font-semibold")).toBe(true);
    const bar = root(host, '[role="progressbar"]');
    expect(bar.getAttribute("aria-valuenow")).toBe("6");
    expect(bar.getAttribute("aria-valuemax")).toBe("10");
  });

  test("albums still to be given are counted in muted text, with no bar before any photo is known", () => {
    const host = mount(savingPart(saving({ albumsLeft: 1, photos: 0, photosLeft: 0 })));
    expect(root(host, "section").dataset.computerSaving).toBe("getting");
    expect(host.querySelector('[role="progressbar"]')).toBeNull();
    const left = root(host, "p.text-muted");
    expect(left.classList.contains("text-muted")).toBe(true);
    expect(left.textContent).toBe(copy("own_computers.albums_left_here", { n: 1 }));
  });

  test("the speed of the albums on their way is shown in the bar's row", () => {
    savingFileActor.send(
      albumSpeedSeen.create({
        speed: { folderId: "a1", bytesPerSecond: 8_400_000, isDone: false },
      }),
    );
    try {
      const host = mount(savingPart(saving({ photosLeft: 4 })));
      expect(root(host, "[data-saving-bar] .text-fg").textContent).toBe(
        copy("gallery.speed", { megabytes: "8.4" }),
      );
    } finally {
      savingFileActor.send(
        albumSpeedSeen.create({
          speed: { folderId: "a1", bytesPerSecond: 0, isDone: true },
        }),
      );
    }
  });

  test("a full computer shows the hint about what is full", () => {
    const host = mount(savingPart(saving({ photosLeft: 4, isFull: true })));
    expect(host.textContent).toContain(
      copy("own_computers.is_full", { here: copy("storage.this_phone") }),
    );
    expect(host.textContent).not.toContain(copy("own_computers.keep_phone_open"));
  });

  test("without WiFi it says what it waits for, and not that it saves", () => {
    const host = mount(savingPart(saving({ photosLeft: 4, isWaitingForWifi: true })));
    expect([host.querySelector("h2"), host.textContent]).toEqual([
      null,
      expect.stringContaining(copy("download.waiting_for_wifi")),
    ]);
  });

  test("otherwise the hint says to keep the phone open", () => {
    const host = mount(savingPart(saving({ photosLeft: 4 })));
    expect(host.textContent).toContain(copy("own_computers.keep_phone_open"));
  });
});
