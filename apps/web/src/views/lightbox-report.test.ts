// @vitest-environment happy-dom
import { describe, it, expect, afterEach, vi } from "vite-plus/test";
import { render } from "lit-html";
import { openLightbox, closeLightbox, lightboxView } from "./lightbox";
import { openReportSheet } from "./report-sheet";
import { galleryActor } from "../machines/gallery-machine";
import type { Photo } from "@justus/core";

const hoisted = vi.hoisted(() => ({
  gateway: { list: vi.fn(), add: vi.fn(), upload: vi.fn(), remove: vi.fn(), folders: vi.fn() },
}));
vi.mock("../gateway", () => ({ gateway: hoisted.gateway }));
vi.mock("./confirm", () => ({ confirmAction: vi.fn(async () => true) }));
vi.mock("./toast", () => ({ toast: vi.fn() }));
vi.mock("./report-sheet", () => ({ openReportSheet: vi.fn() }));

const photo = (over: Partial<Photo>): Photo =>
  ({
    id: "p1",
    url: "blob:p1",
    name: "p1",
    mime: "image/jpeg",
    size: 1,
    addedAt: 0,
    member: { key: "drive-key-ben", name: "Ben" },
    folderId: "f1",
    ...over,
  }) as Photo;

function mountWith(p: Photo) {
  vi.spyOn(galleryActor, "snapshot").mockReturnValue({
    context: { photos: [p], heldRemoves: [] },
    path: [],
  } as never);
  openLightbox(p);
  const host = document.createElement("div");
  document.body.append(host);
  render(lightboxView(), host);
  return host;
}

function chooseReport(host: HTMLElement) {
  const menu = host.querySelector("wa-dropdown");
  expect(menu).not.toBeNull();
  menu!.dispatchEvent(new CustomEvent("wa-select", { detail: { item: { value: "report" } } }));
}

describe("lightbox Report", () => {
  afterEach(() => {
    closeLightbox();
    document.body.innerHTML = "";
    vi.restoreAllMocks();
    vi.mocked(openReportSheet).mockClear();
  });

  it("shows Report for another member's photo", () => {
    const host = mountWith(photo({ mine: false }));
    expect(host.querySelector("wa-dropdown-item[value='report']")).not.toBeNull();
  });

  it("hides Report on your own photo", () => {
    const host = mountWith(photo({ mine: true }));
    expect(host.querySelector("wa-dropdown-item[value='report']")).toBeNull();
  });

  it("opens the report sheet about that photo and its adder", () => {
    const host = mountWith(photo({ mine: false }));
    chooseReport(host);
    expect(openReportSheet).toHaveBeenCalledWith(
      expect.objectContaining({
        folderId: "f1",
        about: { driveKey: "drive-key-ben", photoId: "p1" },
        name: "Ben",
      }),
    );
  });
});
