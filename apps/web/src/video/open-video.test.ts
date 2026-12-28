// @vitest-environment happy-dom
import { afterEach, describe, expect, test, vi } from "vite-plus/test";
import { fakeVideo, type VideoFacts, videoPhoto } from "./fake-video";
import { openVideos } from "./open-video";

interface Device {
  /** What the device answers when asked whether it can decode the shared format. */
  format: string;
  isMotionReduced?: boolean;
}

function viewer(device: Device = { format: "probably" }) {
  return openVideos({
    canPlayType: () => device.format,
    isMotionReduced: () => device.isMotionReduced ?? false,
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
      isSoundOff: false,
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

describe("starting by itself", () => {
  /** Joins a video element and waits until the view would be drawn. */
  async function joined(facts: VideoFacts, device?: Device) {
    const video = fakeVideo(document);
    const open = viewer(device).openVideoFor(videoPhoto(facts));
    open.joinElement(video.element);
    await Promise.resolve();
    return { ...video, open };
  }

  test("a video on this phone plays at once, without sound", async () => {
    const { calls, element } = await joined({ here: true });
    expect({ calls, isMuted: element.muted }).toEqual({
      calls: ["src http://phone.test/a", "play"],
      isMuted: true,
    });
  });

  test("a video on another phone waits for a press, then plays with sound", async () => {
    const { calls, element, open } = await joined({ here: false });
    const before = [...calls];
    open.play();
    expect({ before, calls, isMuted: element.muted }).toEqual({
      before: [],
      calls: ["src http://phone.test/a", "play"],
      isMuted: false,
    });
  });

  test("nothing starts when the person asked for less motion", async () => {
    const { calls } = await joined({ here: true }, { format: "probably", isMotionReduced: true });
    expect(calls).toEqual([]);
  });

  test("a video this device cannot decode does not start", async () => {
    const { calls } = await joined({ here: true }, { format: "" });
    expect(calls).toEqual([]);
  });

  test("a press on play after its end plays it with sound", async () => {
    const { element, emit, open } = await joined({ here: true });
    Object.defineProperty(element, "videoWidth", { value: 720 });
    emit("playing");
    emit("ended");
    const wasMuted = element.muted;
    const state = open.actor.snapshot().path[0];
    open.play();
    expect({ state, wasMuted, isMuted: element.muted }).toEqual({
      state: "poster",
      wasMuted: true,
      isMuted: false,
    });
  });

  test("the speaker button is there while the sound is off, and turns it on", async () => {
    const { element, emit, open } = await joined({ here: true });
    const { isSoundOff } = open.actor.snapshot().context;
    open.turnSoundOn();
    emit("volumechange");
    expect({
      isSoundOff,
      isMuted: element.muted,
      isStillOff: open.actor.snapshot().context.isSoundOff,
    }).toEqual({ isSoundOff: true, isMuted: false, isStillOff: false });
  });

  test("a mute the person chose after turning the sound on stays through a press on play", async () => {
    const { element, emit, open } = await joined({ here: true });
    Object.defineProperty(element, "videoWidth", { value: 720 });
    emit("playing");
    open.turnSoundOn();
    element.muted = true;
    emit("ended");
    open.play();
    expect(element.muted).toBe(true);
  });

  test("a video closed before it starts does not start", async () => {
    const videos = viewer();
    const video = fakeVideo(document);
    videos.openVideoFor(videoPhoto({ here: true })).joinElement(video.element);
    videos.closeVideo();
    await Promise.resolve();
    expect(video.calls).toEqual(["pause", "load"]);
  });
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
