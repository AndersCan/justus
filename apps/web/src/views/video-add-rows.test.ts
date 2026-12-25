// @vitest-environment happy-dom
import { html, render } from "lit-html";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";
import { useAddVideo } from "../add-video/current-add-video";
import type { AddVideo } from "../add-video/create-add-video";
import { copy } from "../copy/copy";
import { addVideoMachine, type AddVideoPort } from "../machines/video/add-video-machine";
import { addProgress } from "./add-progress";
import { followVideoRows } from "./video-add-changes";

const beach = { id: "a", name: "beach.mov", folderId: "home" };
const party = { id: "b", name: "party.mov", folderId: "home" };
const sizes = { original: 120_000_000, default: 24_000_000, high: 60_000_000 };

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
    whileReading: (_folderId, pick) => pick(),
    place: () => {},
    dismiss: (id) => actor.send({ type: "DISMISS_PRESSED", payload: { id } }),
  };
  useAddVideo(addVideo);
  followVideoRows(addVideo);
  render(
    html`<button data-add-photos>Add</button>${addProgress({ batch: null, albums: [{ id: "home", name: "Home" }] })}`,
    host,
  );
  return actor;
}

const rows = () => [...document.querySelectorAll("[data-add-row]")];
const button = (selector: string) => document.querySelector<HTMLButtonElement>(selector);
const settle = () => new Promise((resolve) => setTimeout(resolve, 40));

/** What the row says under the video's name, then under High quality. */
function sizeLines() {
  return [...document.querySelectorAll("[data-add-row] .text-muted:not([aria-hidden])")].map(
    ({ textContent }) => textContent,
  );
}

function dismissButtons() {
  return [...document.querySelectorAll<HTMLButtonElement>("[data-add-row] button")].filter(
    ({ textContent }) => textContent.trim() === copy("gallery.dismiss"),
  );
}
/** The text that tells a screen reader which video a button is for. */
function namedBy(element: typeof document.activeElement | undefined) {
  return document.getElementById(element?.getAttribute("aria-describedby") ?? "")?.textContent;
}

let host: HTMLElement;
beforeEach(() => {
  host = document.createElement("div");
  document.body.append(host);
});
afterEach(() => {
  render(null, host);
  host.remove();
  useAddVideo(undefined);
  vi.unstubAllGlobals();
});

const threePicked = {
  type: "VIDEOS_PICKED" as const,
  payload: { videos: [beach, party, { ...beach, id: "c" }] },
};

function cancelButtonOf(index: number) {
  const cancel = [...(rows()[index]?.querySelectorAll("button") ?? [])].find(
    ({ textContent }) => textContent.trim() === copy("video_add.cancel"),
  );
  if (cancel === undefined) {
    throw new Error(`row ${index} has no Cancel`);
  }
  return cancel;
}

describe("Cancel", () => {
  it("a double tap cancels one video, not the next one that slides under the finger", async () => {
    const actor = start();
    actor.send(threePicked);
    await settle();
    cancelButtonOf(1).click();
    cancelButtonOf(1).click();
    expect(actor.snapshot().context.waiting.map(({ id }) => id)).toEqual(["c"]);
  });
});

function switches() {
  return [...document.querySelectorAll<HTMLElement>('[role="switch"]')];
}

/** Whether each High quality switch is on, top to bottom. */
function answers() {
  return switches().map((one) => one.getAttribute("aria-checked"));
}

describe("High quality on videos that wait", () => {
  it("is offered on each, for itself, and is off for the next pick", async () => {
    const actor = start();
    actor.send(threePicked);
    await settle();
    expect(answers()).toEqual(["false", "false", "false"]);
    expect(sizeLines().at(-1)).toBe(copy("video_add.high_off_no_size"));

    switches()[1]?.click();
    expect(answers()).toEqual(["false", "true", "false"]);
    const turnedOn = copy("video_add.high_on_no_size");
    expect(sizeLines().filter((line) => line === turnedOn)).toEqual([turnedOn]);

    actor.send({ type: "VIDEOS_PICKED", payload: { videos: [{ ...beach, id: "d" }] } });
    expect(answers()).toEqual(["false", "true", "false", "false"]);
  });
});

/** What each row says its video is doing, top to bottom. */
function stateTexts() {
  return rows().map((row) =>
    row.querySelector(".text-muted:not([aria-hidden])")?.textContent?.trim(),
  );
}

describe("videos that wait", () => {
  it("say what they wait for: the photos for the first, then the one before", async () => {
    const actor = start();
    actor.send({ type: "PHOTOS_STARTED" });
    actor.send(threePicked);
    const before = copy("video_add.waiting");
    expect(stateTexts()).toEqual([copy("video_add.waiting_for_photos"), before, before]);
    expect(document.querySelector("[role=progressbar]")).toBeNull();

    actor.send({ type: "PHOTOS_ENDED" });
    await settle();
    expect(stateTexts().slice(1)).toEqual([before, before]);
  });

  it("wait for the one before while a video runs, also when photos are being added", async () => {
    const actor = start();
    actor.send(threePicked);
    await settle();
    actor.send({ type: "PHOTOS_STARTED" });
    const before = copy("video_add.waiting");
    expect(stateTexts().slice(1)).toEqual([before, before]);
  });
});

describe("a large video", () => {
  function largeNotes() {
    return [...document.querySelectorAll("[data-large-video]")].map(
      ({ textContent }) => textContent,
    );
  }

  it("says so, and shows High quality switched off with the reason", async () => {
    const large = { original: 3_000_000_000, default: 900_000_000, highTooLarge: 2_000_000_000 };
    const actor = start({ check: () => Promise.resolve({ sizes: large }) });
    actor.send({ type: "VIDEOS_PICKED", payload: { videos: [beach] } });
    await settle();
    expect(largeNotes()).toEqual([copy("video_add.large")]);
    expect(sizeLines().at(-1)).toBe(
      "Full HD is for shorter videos. This one would be about 2.0 GB.",
    );
    expect(switches().map((one) => one.hasAttribute("disabled"))).toEqual([true]);
    expect(answers()).toEqual(["false"]);
    expect(cancelButtonOf(0).disabled).toBe(false);
  });

  it("has High quality switched off while it still waits, and a tap changes nothing", async () => {
    const actor = start();
    const play = { ...party, highTooLarge: 2_000_000_000 };
    actor.send({ type: "VIDEOS_PICKED", payload: { videos: [beach, play] } });
    await settle();
    expect(switches().map((one) => one.hasAttribute("disabled"))).toEqual([false, true]);
    expect(sizeLines().at(-1)).toBe(
      "Full HD is for shorter videos. This one would be about 2.0 GB.",
    );
    actor.send({ type: "QUALITY_PICKED", payload: { id: play.id, quality: "high" } });
    expect(answers()).toEqual(["false", "false"]);
  });

  it("says nothing about a video of an ordinary size", async () => {
    const actor = start();
    actor.send({ type: "VIDEOS_PICKED", payload: { videos: [beach] } });
    await settle();
    expect(largeNotes()).toEqual([]);
  });
});

describe("videos being added", () => {
  it("draws nothing while videos are off", () => {
    render(html`${addProgress({ batch: null, albums: [{ id: "home", name: "Home" }] })}`, host);
    expect(document.body.textContent).toBe("");
  });

  it("shows a row per video, with High off at first and never kept for the next video", async () => {
    const actor = start();
    actor.send({ type: "VIDEOS_PICKED", payload: { videos: [beach, party] } });
    await settle();
    expect(rows()).toHaveLength(2);
    expect(document.querySelectorAll("[role=switch]")).toHaveLength(2);
    expect(button("[role=switch]")?.getAttribute("aria-checked")).toBe("false");
    button("[role=switch]")?.click();
    await settle();
    expect(button("[role=switch]")?.getAttribute("aria-checked")).toBe("true");
    actor.send({ type: "CANCEL_PRESSED", payload: { id: "a" } });
    await settle();
    expect(rows()).toHaveLength(1);
    expect(button("[role=switch]")?.getAttribute("aria-checked")).toBe("false");
  });

  it("says to keep the app open until the last one is done", async () => {
    const actor = start({ check: () => Promise.resolve({ reason: "soundLost" }) });
    actor.send({ type: "VIDEOS_PICKED", payload: { videos: [beach] } });
    expect(host.textContent).toContain(copy("gallery.you_can_leave_this_page"));
    await settle();
    expect(host.textContent).not.toContain(copy("gallery.you_can_leave_this_page"));
  });

  it("tells two small sizes apart", async () => {
    const small = { original: 3_000_000, default: 800_000, high: 1_300_000 };
    const actor = start({ check: () => Promise.resolve({ sizes: small }) });
    actor.send({ type: "VIDEOS_PICKED", payload: { videos: [beach] } });
    await settle();
    expect(button("[role=switch]")?.textContent).toContain("Turn on for Full HD, about 1.3 MB.");
  });

  it("says how large the video is, and what each side of the switch makes of it", async () => {
    start().send({ type: "VIDEOS_PICKED", payload: { videos: [beach] } });
    await settle();
    expect(sizeLines()).toEqual([
      "Making an HD copy, about 24 MB…",
      "Turn on for Full HD, about 60 MB. Everyone who plays it downloads it too, using their own data and storage.",
    ]);
    button("[role=switch]")?.click();
    await settle();
    expect(sizeLines()).toEqual([
      "Making a Full HD copy, about 60 MB…",
      "Turn off for HD, about 24 MB. Everyone who plays it downloads it too, using their own data and storage.",
    ]);
  });

  it("reads the switch as its name, and the sizes after it", async () => {
    start().send({ type: "VIDEOS_PICKED", payload: { videos: [beach] } });
    await settle();
    const toggle = button("[role=switch]");
    const textOf = (attribute: string) =>
      document.getElementById(toggle?.getAttribute(attribute) ?? "")?.textContent;
    expect([textOf("aria-labelledby"), textOf("aria-describedby")]).toEqual([
      "High quality",
      "Turn on for Full HD, about 60 MB. Everyone who plays it downloads it too, using their own data and storage.",
    ]);
  });

  it("hides the switch when High is not offered", async () => {
    const actor = start({
      check: () => Promise.resolve({ sizes: { original: 120_000_000, default: 24_000_000 } }),
    });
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
    expect(button(".ui-btn-primary")).toBeNull();
    expect(rows()[0]?.textContent).toContain(copy("video_add.add_right_lost"));
  });

  it("says so when the album refuses the finished video", async () => {
    const actor = start({
      shrink: () => Promise.resolve({ file: { path: "a.mp4", posterPath: "a.jpg" } }),
      save: () => Promise.resolve({ reason: "addRightLost" }),
    });
    actor.send({ type: "VIDEOS_PICKED", payload: { videos: [beach] } });
    await settle();
    expect(rows()[0]?.textContent).toContain(copy("video_add.add_right_lost"));
  });

  it("dismisses a failed video from its own card, and the focus stays in the list", async () => {
    const actor = start({ check: () => Promise.resolve({ reason: "soundLost" }) });
    actor.send({ type: "VIDEOS_PICKED", payload: { videos: [beach, party] } });
    await settle();
    const [dismissBeach, ...others] = dismissButtons();
    expect(others).toHaveLength(1);
    expect(namedBy(dismissBeach)).toBe("beach.mov");
    dismissBeach?.focus();
    dismissBeach?.click();
    await settle();
    expect(rows()).toHaveLength(1);
    expect(namedBy(document.activeElement)).toBe("party.mov");
  });

  it("dismisses all added videos at once, from the last of their cards", async () => {
    const actor = start({
      shrink: () => Promise.resolve({ file: { path: "a.mp4", posterPath: "a.jpg" } }),
      save: () => Promise.resolve({ added: true }),
    });
    actor.send({ type: "VIDEOS_PICKED", payload: { videos: [beach, party] } });
    await settle();
    expect(rows()).toHaveLength(2);
    const [dismiss, ...others] = dismissButtons();
    expect(others).toHaveLength(0);
    dismiss?.click();
    await settle();
    expect(rows()).toHaveLength(0);
  });

  it("moves the focus to the next row, then to the add button", async () => {
    const actor = start();
    actor.send({ type: "VIDEOS_PICKED", payload: { videos: [beach, party] } });
    await settle();
    // Two presses at different places, not one double tap.
    for (const [y, place] of [
      [100, "party.mov"],
      [200, "Add"],
    ] as const) {
      const cancel = button("[data-add-row] button");
      cancel?.focus();
      cancel?.dispatchEvent(new MouseEvent("click", { bubbles: true, clientY: y }));
      await settle();
      const active = document.activeElement;
      expect(active?.getAttribute("aria-label") ?? active?.textContent).toContain(place);
    }
  });
});
