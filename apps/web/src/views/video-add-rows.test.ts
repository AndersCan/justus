// @vitest-environment happy-dom
import { html, render } from "lit-html";
import { afterEach, beforeEach, describe, expect, it } from "vite-plus/test";
import { useAddVideo } from "../add-video/current-add-video";
import type { AddVideo } from "../add-video/create-add-video";
import { addVideoMachine, type AddVideoPort } from "../machines/video/add-video-machine";
import { videoAddRows } from "./video-add-rows";
import { followVideoRows } from "./video-add-changes";

const beach = { id: "a", name: "beach.mov", folderId: "home" };
const party = { id: "b", name: "party.mov", folderId: "home" };
const sizes = { default: 24_000_000, high: 60_000_000 };

function start(port: Partial<AddVideoPort> = {}) {
  const actor = addVideoMachine.create({
    port: {
      check: () => Promise.resolve({ sizes }),
      shrink: () => new Promise(() => {}),
      save: () => new Promise(() => {}),
      cleanUp: () => Promise.resolve(),
      ...port,
    },
  });
  const addVideo: AddVideo = {
    actor,
    pick: () => Promise.resolve("nothingPicked"),
    cancel: (id) => actor.send({ type: "CANCEL_PRESSED", payload: { id } }),
    retry: (id) => actor.send({ type: "RETRY_PRESSED", payload: { id } }),
    chooseQuality: (choice) => actor.send({ type: "QUALITY_PICKED", payload: choice }),
    readAhead: () => Promise.resolve("nothingPicked"),
    place: () => {},
    drop: () => {},
    dismissEnded: () => actor.send({ type: "DISMISS_PRESSED" }),
  };
  useAddVideo(addVideo);
  followVideoRows(addVideo);
  render(html`<button data-add-photos>Add</button>${videoAddRows(["home"])}`, host);
  return actor;
}

const rows = () => [...document.querySelectorAll("[data-video-row]")];
const button = (selector: string) => document.querySelector<HTMLButtonElement>(selector);
const settle = () => new Promise((resolve) => setTimeout(resolve, 40));

let host: HTMLElement;
beforeEach(() => {
  host = document.createElement("div");
  document.body.append(host);
});
afterEach(() => {
  render(null, host);
  host.remove();
  useAddVideo(undefined);
});

describe("videos being added", () => {
  it("draws nothing while videos are off", () => {
    render(html`${videoAddRows(["home"])}`, host);
    expect(document.body.textContent).toBe("");
  });

  it("shows a row per video, with High off at first and never kept for the next video", async () => {
    const actor = start();
    actor.send({ type: "VIDEOS_PICKED", payload: { videos: [beach, party] } });
    await settle();
    expect(rows()).toHaveLength(2);
    expect(document.querySelectorAll("[role=switch]")).toHaveLength(1);
    expect(button("[role=switch]")?.getAttribute("aria-checked")).toBe("false");
    button("[role=switch]")?.click();
    await settle();
    expect(button("[role=switch]")?.getAttribute("aria-checked")).toBe("true");
    actor.send({ type: "CANCEL_PRESSED", payload: { id: "a" } });
    await settle();
    expect(rows()).toHaveLength(1);
    expect(button("[role=switch]")?.getAttribute("aria-checked")).toBe("false");
  });

  it("hides the switch when High is not offered", async () => {
    const actor = start({ check: () => Promise.resolve({ sizes: { default: 24_000_000 } }) });
    actor.send({ type: "VIDEOS_PICKED", payload: { videos: [beach] } });
    await settle();
    expect(rows()).toHaveLength(1);
    expect(button("[role=switch]")).toBeNull();
  });

  it("offers a retry only after an interruption", async () => {
    const actor = start({ shrink: () => Promise.resolve({ interrupted: true }) });
    actor.send({ type: "VIDEOS_PICKED", payload: { videos: [beach] } });
    await settle();
    expect(button(".ui-btn-primary")?.getAttribute("aria-label")).toContain("beach.mov");
    actor.send({ type: "ADD_RIGHT_LOST", payload: { folderId: "home" } });
    await settle();
    expect(rows()).toHaveLength(0);
  });

  it("moves the focus to the next row, then to the add button", async () => {
    const actor = start();
    actor.send({ type: "VIDEOS_PICKED", payload: { videos: [beach, party] } });
    await settle();
    for (const place of ["party.mov", "Add"]) {
      const cancel = button("[data-video-row] button");
      cancel?.focus();
      cancel?.click();
      await settle();
      const active = document.activeElement;
      expect(active?.getAttribute("aria-label") ?? active?.textContent).toContain(place);
    }
  });
});
