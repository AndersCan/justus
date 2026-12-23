// @vitest-environment happy-dom
import { html, render } from "lit-html";
import { expect, test, vi } from "vite-plus/test";
import { copy } from "../copy/copy";
import { pickedPhotos } from "../machines/picked-photos-machine";
import { pickedPhotosInput } from "./photo-picker";
import { albumSheet } from "./share-to-album";
import { toast } from "./toast";

vi.mock("../gateway", () => ({ bus: {}, gateway: { list: vi.fn() } }));

test("the host is on the page, empty, as a polite status line before any toast", () => {
  const host = document.querySelector("[data-toast-host]");
  expect(host?.getAttribute("role")).toBe("status");
  expect(host?.getAttribute("aria-atomic")).toBe("false");
  expect(host?.textContent?.trim()).toBe("");
});

test("a toast is a plain child of the host", () => {
  toast("Deleted “b”.");
  const host = document.querySelector("[data-toast-host]");
  expect(host?.querySelector(".justus-toast")?.textContent).toContain("Deleted “b”.");
  expect(host?.querySelectorAll("[role],[aria-live]").length).toBe(0);
});

test("a photo and a refused video picked on Photos: the open album sheet says why the video is missing", async () => {
  const page = document.createElement("div");
  document.body.append(page);
  render(html`${pickedPhotosInput(pickedPhotos.picked)}${albumSheet()}`, page);
  const input = page.querySelector("input");
  const files = [new File(["p"], "beach.png", { type: "image/png" })];
  files.push(new File(["v"], "party.mp4", { type: "video/mp4" }));
  Object.defineProperty(input, "files", { value: files, configurable: true });
  input?.dispatchEvent(new Event("change"));
  await vi.waitFor(() => expect(page.querySelector("dialog")?.open).toBe(true));
  const shown = page.querySelector("dialog [data-toast-host]")?.textContent;
  expect(shown).toContain(copy("video_add.not_on_this_computer"));
  pickedPhotos.cancel();
});
