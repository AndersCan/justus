// @vitest-environment happy-dom
import { render } from "lit-html";
import { afterEach, describe, expect, test } from "vite-plus/test";
import { videoPlayerEvents } from "../machines/video/player-machine";
import { find, type VideoFacts, videoPhoto } from "../video/fake-video";
import type { AlbumOnComputer } from "../machines/own-computer/album-on-computer";
import { openVideos } from "../video/open-video";
import { isVideoPhoto, videoPlayer } from "./video-player";

interface Device {
  format?: string;
  isLinuxComputer?: boolean;
  /** How the person's computers stand with the album. */
  onComputers?: AlbumOnComputer[];
}

const SLOW = "This video is slow to load. Justus keeps trying.";
const SOUND_KEY = "justus:video-sound";

/** The player drawn beside a Close button, as in the viewer. */
function draw(facts: VideoFacts = {}, device: Device = {}) {
  const escapes: string[] = [];
  const photo = { ...videoPhoto(facts), thumbUrl: "http://phone.test/poster" };
  const videos = openVideos({
    canPlayType: () => device.format ?? "probably",
    isMotionReduced: () => true,
    fetchPart: () => Promise.reject(new TypeError("offline")),
    mayFetchUnasked: () => true,
    onNetworkSeen: () => {},
    isOwnComputerOnline: () => false,
    onOwnComputersRead: () => {},
  });
  const open = videos.openVideoFor(photo);
  const host = document.createElement("div");
  host.innerHTML = `<div data-part="top"><button>Close</button></div><main></main>`;
  document.body.append(host);
  const slot = find(host, { selector: "main" });
  if (isVideoPhoto(photo)) {
    const isLinuxComputer = device.isLinuxComputer ?? false;
    const options = {
      open,
      isLinuxComputer,
      onEscape: () => escapes.push("escape"),
      watchComputers: (show: (onComputers: AlbumOnComputer[]) => unknown) =>
        show(device.onComputers ?? []),
    };
    render(videoPlayer(photo, options), slot);
  }
  const video = find(slot, { selector: "video" });
  if (!(video instanceof HTMLVideoElement)) throw new Error("not a video");
  Object.assign(video, { play: () => Promise.resolve() });
  return { open, slot, video, escapes, videos, photo };
}

function playButton(slot: HTMLElement) {
  return slot.querySelector<HTMLButtonElement>("[data-play-video]");
}

function unmuteButton(slot: HTMLElement) {
  return slot.querySelector<HTMLButtonElement>('button[aria-label="Unmute"]');
}

function status(slot: HTMLElement) {
  return slot.querySelector("[role=status]")?.textContent?.trim();
}

function controlsOf(video: HTMLElement) {
  return {
    controls: video.hasAttribute("controls"),
    isHidden: video.getAttribute("aria-hidden") === "true",
    tabindex: video.getAttribute("tabindex"),
  };
}

afterEach(() => {
  document.body.innerHTML = "";
});

describe("the video player before play", () => {
  test("offers play with the length and size, and has no source", () => {
    const { slot, video } = draw();
    expect({
      label: playButton(slot)?.getAttribute("aria-label"),
      text: slot.textContent?.trim(),
      hasSource: video.hasAttribute("src"),
      ...controlsOf(video),
    }).toEqual({
      label: "Play video, 0:42, uses 12 MB of data",
      text: "0:42 · uses 12 MB of data",
      hasSource: false,
      controls: false,
      isHidden: true,
      tabindex: "-1",
    });
  });

  test("says nothing of data for a video this phone has", () => {
    const { slot } = draw({ here: true });
    expect([playButton(slot)?.getAttribute("aria-label"), slot.textContent?.trim()]).toEqual([
      "Play video, 0:42, 12 MB",
      "0:42",
    ]);
  });

  test("never mutes the video or starts it by itself", () => {
    const { video } = draw();
    expect(video.hasAttribute("muted") || video.hasAttribute("autoplay")).toBe(false);
  });
});

describe("the video player after play", () => {
  test("shows the device's controls on the video and puts focus there", () => {
    const { slot, video } = draw();
    playButton(slot)?.click();
    expect(controlsOf(video)).toEqual({ controls: true, isHidden: false, tabindex: "0" });
    expect(document.activeElement).toBe(video);
    expect(status(slot)).toBe("Loading video");
  });

  test("shows nothing over a playing video", () => {
    const { slot, open } = draw();
    playButton(slot)?.click();
    open.actor.send(videoPlayerEvents.started.create());
    expect({
      status: status(slot),
      spinners: slot.querySelectorAll("[data-spinner]").length,
    }).toEqual({
      status: "",
      spinners: 0,
    });
  });

  test("offers the sound while a playing video is muted, then focus goes to the video", () => {
    const { slot, video, open } = draw();
    playButton(slot)?.click();
    open.actor.send(videoPlayerEvents.started.create());
    const before = unmuteButton(slot) !== null;
    video.muted = true;
    video.dispatchEvent(new Event("volumechange"));
    const whileMuted = unmuteButton(slot) !== null;
    unmuteButton(slot)?.click();
    video.dispatchEvent(new Event("volumechange"));
    expect({
      before,
      whileMuted,
      after: unmuteButton(slot) !== null,
      isMuted: video.muted,
    }).toEqual({
      before: false,
      whileMuted: true,
      after: false,
      isMuted: false,
    });
    expect(document.activeElement).toBe(video);
  });

  test("puts focus back on play when the video ends", async () => {
    const { slot, open } = draw();
    playButton(slot)?.click();
    open.actor.send(videoPlayerEvents.started.create());
    open.actor.send(videoPlayerEvents.ended.create());
    await Promise.resolve();
    expect(document.activeElement).toBe(playButton(slot));
  });

  test("puts focus on Close when the video turns out not to play", async () => {
    const { slot, open } = draw();
    playButton(slot)?.click();
    open.actor.send(videoPlayerEvents.decodeFailed.create());
    await Promise.resolve();
    expect(status(slot)).toBe("Justus can't play this video here. Try another phone or computer.");
    expect(document.activeElement?.textContent).toBe("Close");
  });

  test("waits with a spinner when the phone with it leaves", () => {
    const { slot, open } = draw();
    playButton(slot)?.click();
    open.actor.send(videoPlayerEvents.holdersChanged.create({ connected: false }));
    expect(status(slot)).toBe("Ben's phone isn't connected. The video plays when it is.");
    expect(slot.querySelector("[data-spinner]")).not.toBeNull();
    expect(playButton(slot)).toBeNull();
  });

  test("offers play again after a failed fetch while a phone with it is connected", () => {
    const { slot, open } = draw();
    playButton(slot)?.click();
    open.actor.send(videoPlayerEvents.fetchFailed.create());
    playButton(slot)?.click();
    expect(open.actor.snapshot().path[0]).toBe("fetchingVideo");
  });
});

describe("a video that cannot start", () => {
  test("says a video is slow to come while a phone with it is connected, and the line stands still on each try", () => {
    const { open, slot } = draw();
    open.play();
    open.actor.send(videoPlayerEvents.fetchFailed.create());
    const line = slot.querySelector("[role=status] p");
    expect(status(slot)).toBe(SLOW);
    open.actor.send(videoPlayerEvents.retryDue.create());
    expect([status(slot), slot.querySelector("[role=status] p") === line]).toEqual([SLOW, true]);
    open.actor.send(videoPlayerEvents.holdersChanged.create({ connected: false }));
    expect(status(slot)).toBe("Ben's phone isn't connected. The video plays when it is.");
  });

  test("says a computer that is online may have the video, with the photos it is left to save", () => {
    const homeMac: AlbumOnComputer = {
      computer: { identity: "home", name: "Home Mac", isOnline: true },
      kind: "left",
      photosLeft: 12,
      notKept: 0,
    };
    const { open, slot, videos } = draw({ isFriendConnected: false }, { onComputers: [homeMac] });
    open.play();
    videos.photoRefreshed(videoPhoto());
    playButton(slot)?.click();
    open.actor.send(videoPlayerEvents.fetchFailed.create());
    expect(status(slot)).toBe("This video hasn't loaded yet. 12 photos left to save to Home Mac.");
  });

  test("says nobody connected has it, and offers play once someone does", () => {
    const { slot, videos, open } = draw({ isFriendConnected: false });
    playButton(slot)?.click();
    expect(status(slot)).toBe(
      "No phone with this video is connected. Ask someone who has it to open Justus.",
    );
    expect(document.activeElement?.textContent).toBe("Close");
    videos.photoRefreshed(videoPhoto());
    expect({ state: open.actor.snapshot().path[0], hasButton: playButton(slot) !== null }).toEqual({
      state: "poster",
      hasButton: true,
    });
  });

  test("says there is no space, with play and no spinner, and play tries again", async () => {
    const { slot, open } = draw();
    playButton(slot)?.click();
    open.actor.send(videoPlayerEvents.noSpaceFound.create());
    await Promise.resolve();
    expect({
      status: status(slot),
      hasSpinner: slot.querySelector("[data-spinner]") !== null,
      hasFocus: document.activeElement === playButton(slot),
    }).toEqual({
      status: "Not enough free space to download this video. Make some room, then play it again.",
      hasSpinner: false,
      hasFocus: true,
    });
    playButton(slot)?.click();
    expect(status(slot)).toBe("Loading video");
  });

  test.each([
    [{ codec: "av1" }, {}, "Update Justus to play this video"],
    [{}, { format: "" }, "Justus can't play this video here. Try another phone or computer."],
    [
      {},
      { format: "", isLinuxComputer: true },
      "This computer is missing software to play videos. Installing “GStreamer libav” may help. Or play it on your phone.",
    ],
  ])("says why, without a play button: %o %o", (facts, device, message) => {
    const { slot } = draw(facts, device);
    expect({ status: status(slot), hasButton: playButton(slot) !== null }).toEqual({
      status: message,
      hasButton: false,
    });
  });
});

describe("a start by itself that the browser refuses", () => {
  test("ends with the app's play button and no device controls on the video", async () => {
    const original = Reflect.get(HTMLVideoElement.prototype, "play");
    let tries = 0;
    HTMLVideoElement.prototype.play = () => {
      tries += 1;
      return Promise.reject(new DOMException("refused", "NotAllowedError"));
    };
    localStorage.setItem(SOUND_KEY, "on");
    try {
      // Not the draw() above: its stub play would replace the refusing one after the start.
      const photo = { ...videoPhoto(), thumbUrl: "http://phone.test/poster" };
      const videos = openVideos({
        canPlayType: () => "probably",
        isMotionReduced: () => false,
        fetchPart: () => Promise.reject(new TypeError("offline")),
        mayFetchUnasked: () => true,
        onNetworkSeen: () => {},
        isOwnComputerOnline: () => false,
        onOwnComputersRead: () => {},
      });
      const open = videos.openVideoFor(photo);
      const host = document.createElement("div");
      host.innerHTML = `<div data-part="top"><button>Close</button></div><main></main>`;
      document.body.append(host);
      const slot = find(host, { selector: "main" });
      if (!isVideoPhoto(photo)) throw new Error("not a video");
      const options: Parameters<typeof videoPlayer>[1] = {
        open,
        isLinuxComputer: false,
        onEscape() {},
        watchComputers: (show) => show([]),
      };
      render(videoPlayer(photo, options), slot);
      const video = find(slot, { selector: "video" });
      // The start, its retry muted and the refusal of that retry all run in microtasks.
      await new Promise((resolve) => setTimeout(resolve, 0));
      expect({
        controls: video.hasAttribute("controls"),
        hasPlayButton: playButton(slot) !== null,
        state: open.actor.snapshot().path[0],
        tries,
      }).toEqual({ controls: false, hasPlayButton: true, state: "poster", tries: 2 });
    } finally {
      HTMLVideoElement.prototype.play = original;
      localStorage.removeItem(SOUND_KEY);
    }
  });
});

describe("keys on the player", () => {
  test("Escape closes the viewer", () => {
    const { video, escapes } = draw();
    video.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    expect(escapes).toEqual(["escape"]);
  });

  test("Escape in full screen only leaves full screen", () => {
    const { video, escapes } = draw();
    Object.defineProperty(document, "fullscreenElement", { configurable: true, value: video });
    video.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    Reflect.deleteProperty(document, "fullscreenElement");
    expect(escapes).toEqual([]);
  });
});
