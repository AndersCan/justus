// @vitest-environment happy-dom
import { afterEach, describe, expect, test, vi } from "vite-plus/test";
import { fakeVideo, type VideoFacts, videoPhoto } from "./fake-video";
import { openVideos } from "./open-video";

interface Device {
  /** What the device answers when asked whether it can decode the shared format. */
  format: string;
}

function viewer(device: Device = { format: "probably" }) {
  return openVideos({
    canPlayType: () => device.format,
    fetchPart: () => Promise.reject(new TypeError("offline")),
  });
}

/** What the viewer knows about a video it just opened. */
function startOf(facts: VideoFacts, device?: Device) {
  const { actor } = viewer(device).openVideoFor(videoPhoto(facts));
  const { path, context } = actor.snapshot();
  return { state: path[0], ...context };
}

describe("opening a video", () => {
  test("knows whether a phone with it is connected", () => {
    expect(startOf({ isFriendConnected: false })).toEqual({
      state: "poster",
      position: 0,
      held: false,
      holderConnected: false,
      isSlow: false,
      reason: undefined,
    });
  });

  test("knows this phone holds a video it added", () => {
    expect(startOf({ mine: true }).held).toBe(true);
  });

  test("asks for an update for a format this app does not know", () => {
    expect(startOf({ codec: "av1" }).reason).toBe("updateApp");
  });

  test("says so when this device cannot decode videos", () => {
    expect(startOf({}, { format: "" }).reason).toBe("cannotDecode");
  });

  test("keeps the same player while the same video is open", () => {
    const videos = viewer();
    const first = videos.openVideoFor(videoPhoto());
    expect(videos.openVideoFor(videoPhoto())).toBe(first);
  });
});

afterEach(() => {
  vi.useRealTimers();
});

describe("an open video", () => {
  test("stops when another one opens", () => {
    const videos = viewer();
    const video = fakeVideo(document);
    videos.openVideoFor(videoPhoto()).joinElement(video.element);
    videos.openVideoFor(videoPhoto({ id: "b" }));
    expect(video.calls).toEqual(["pause", "load"]);
  });

  test("stops when the viewer closes, and the next one starts fresh", () => {
    const videos = viewer();
    const video = fakeVideo(document);
    const first = videos.openVideoFor(videoPhoto());
    first.joinElement(video.element);
    first.play();
    videos.closeVideo();
    const second = videos.openVideoFor(videoPhoto());
    expect({ calls: video.calls, next: second.actor.snapshot().path[0] }).toEqual({
      calls: ["src http://phone.test/a", "play", "pause", "load"],
      next: "poster",
    });
  });

  test("waits when the friend's phone leaves and goes on when it is back", () => {
    const videos = viewer();
    const open = videos.openVideoFor(videoPhoto());
    open.joinElement(fakeVideo(document).element);
    open.play();
    vi.useFakeTimers();
    const states = [true, false, true].map((isFriendConnected) => {
      videos.photoRefreshed(videoPhoto({ isFriendConnected }));
      vi.advanceTimersByTime(2000);
      return open.actor.snapshot().path[0];
    });
    expect(states).toEqual(["fetchingVideo", "holderDropped", "fetchingVideo"]);
  });

  test("keeps still while the friend's phone changes networks", () => {
    vi.useFakeTimers();
    const videos = viewer();
    const open = videos.openVideoFor(videoPhoto());
    open.play();
    let dropsTold = 0;
    open.actor.on("change", {
      fn: (player) => {
        dropsTold += player.context.holderConnected ? 0 : 1;
      },
    });
    for (const isFriendConnected of [false, true, false, false, true]) {
      videos.photoRefreshed(videoPhoto({ isFriendConnected }));
      vi.advanceTimersByTime(900);
    }
    vi.advanceTimersByTime(10_000);
    expect(dropsTold).toBe(0);
  });

  test("is told nothing more once it is closed", () => {
    vi.useFakeTimers();
    const videos = viewer();
    const open = videos.openVideoFor(videoPhoto());
    videos.photoRefreshed(videoPhoto({ isFriendConnected: false }));
    videos.closeVideo();
    vi.advanceTimersByTime(10_000);
    expect(open.actor.snapshot().context.holderConnected).toBe(true);
  });

  test("needs nobody once this phone holds the whole video", () => {
    const videos = viewer();
    const open = videos.openVideoFor(videoPhoto());
    open.play();
    videos.photoRefreshed(videoPhoto({ here: true, isFriendConnected: false }));
    expect(open.actor.snapshot().context.held).toBe(true);
  });

  test("ignores news about another photo", () => {
    const videos = viewer();
    const open = videos.openVideoFor(videoPhoto());
    videos.photoRefreshed(videoPhoto({ id: "b", isFriendConnected: false }));
    expect(open.actor.snapshot().context.holderConnected).toBe(true);
  });
});
