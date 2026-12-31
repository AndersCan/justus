// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, test, vi } from "vite-plus/test";
import type { Photo } from "@justus/core";
import { fakeVideo, type VideoFacts, videoPhoto } from "./fake-video";
import { openVideos } from "./open-video";

const SOUND_KEY = "justus:video-sound";

interface Device {
  /** What the device answers when asked whether it can decode the shared format. */
  format: string;
  isMotionReduced?: boolean;
  /** What the device answers when asked whether opening a video may fetch it without a press. */
  mayFetch?: boolean;
  /** Who hears of a report of the connection. */
  networkListeners?: (() => void)[];
  /** Whether one of this person's computers is connected now. */
  ownComputerOnline?: boolean;
  /** What a fetch of a part answers. Unset: the phone is offline. */
  fetchPart?: () => Promise<Response>;
  /** Who hears of a read of this person's computers. */
  computerListeners?: (() => void)[];
}

function viewer(device: Device = { format: "probably" }) {
  return openVideos({
    canPlayType: () => device.format,
    isMotionReduced: () => device.isMotionReduced ?? false,
    fetchPart: device.fetchPart ?? (() => Promise.reject(new TypeError("offline"))),
    mayFetchUnasked: () => device.mayFetch ?? true,
    onNetworkSeen: (listener) => device.networkListeners?.push(listener),
    isOwnComputerOnline: () => device.ownComputerOnline ?? false,
    onOwnComputersRead: (listener) => device.computerListeners?.push(listener),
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
  vi.restoreAllMocks();
  vi.useRealTimers();
  localStorage.clear();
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

  test("a video on another phone starts at once, muted, when this phone may fetch it", async () => {
    const { calls, element } = await joined({ here: false });
    expect({
      calls,
      isMuted: element.muted,
      saved: localStorage.getItem(SOUND_KEY) ?? undefined,
    }).toEqual({
      calls: ["src http://phone.test/a", "play"],
      isMuted: true,
      saved: undefined,
    });
  });

  test("a video on another phone waits for a press, then plays with sound, when this phone may not fetch it", async () => {
    const { calls, element, open } = await joined(
      { here: false },
      { format: "probably", mayFetch: false },
    );
    const before = [...calls];
    open.play();
    expect({ before, calls, isMuted: element.muted }).toEqual({
      before: [],
      calls: ["src http://phone.test/a", "play"],
      isMuted: false,
    });
  });

  test("a video on another phone starts with sound when the choice is on and this phone may fetch it", async () => {
    localStorage.setItem(SOUND_KEY, "on");
    const { calls, element } = await joined({ here: false });
    expect({ calls, isMuted: element.muted }).toEqual({
      calls: ["src http://phone.test/a", "play"],
      isMuted: false,
    });
  });

  test("a video on another phone does not start when no phone with it is connected, though this phone may fetch it", async () => {
    const { calls, open } = await joined({ here: false, isFriendConnected: false });
    expect({ calls, state: open.actor.snapshot().path[0] }).toEqual({ calls: [], state: "poster" });
  });

  test("a video on another phone does not start when the person asked for less motion, though this phone may fetch it", async () => {
    const { calls } = await joined(
      { here: false },
      { format: "probably", isMotionReduced: true, mayFetch: true },
    );
    expect(calls).toEqual([]);
  });

  test("a video this phone holds starts when this phone may not fetch others", async () => {
    const { calls, element } = await joined(
      { here: true },
      { format: "probably", mayFetch: false },
    );
    expect({ calls, isMuted: element.muted }).toEqual({
      calls: ["src http://phone.test/a", "play"],
      isMuted: true,
    });
  });

  test("a video on another phone that was not allowed at opening does not start when it becomes allowed", async () => {
    const device = { format: "probably", mayFetch: false };
    const videos = viewer(device);
    const video = fakeVideo(document);
    const open = videos.openVideoFor(videoPhoto({ here: false }));
    open.joinElement(video.element);
    device.mayFetch = true;
    videos.photoRefreshed(videoPhoto({ here: false, isFriendConnected: true }));
    await Promise.resolve();
    expect(video.calls).toEqual([]);
  });

  test("a video on another phone that started itself is stopped without a source when the viewer closes", async () => {
    const videos = viewer();
    const video = fakeVideo(document);
    videos.openVideoFor(videoPhoto({ here: false })).joinElement(video.element);
    await Promise.resolve();
    videos.closeVideo();
    expect({
      lastCalls: video.calls.slice(-2),
      hasSource: video.element.hasAttribute("src"),
    }).toEqual({ lastCalls: ["pause", "load"], hasSource: false });
  });

  test("opening the next video stops the first one that started itself without a source", async () => {
    const videos = viewer();
    const video = fakeVideo(document);
    videos.openVideoFor(videoPhoto({ here: false })).joinElement(video.element);
    await Promise.resolve();
    videos.openVideoFor(videoPhoto({ id: "b", here: false }));
    expect({
      lastCalls: video.calls.slice(-2),
      hasSource: video.element.hasAttribute("src"),
    }).toEqual({ lastCalls: ["pause", "load"], hasSource: false });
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

  test("a video on another phone is not fetched when it opens after the app went to the background", async () => {
    // The viewer opens a frame after the tap, inside a view transition: the page can be hidden by then.
    Object.defineProperty(document, "visibilityState", { value: "hidden", configurable: true });
    const { calls } = await joined({ here: false });
    Reflect.deleteProperty(document, "visibilityState");
    expect(calls).toEqual([]);
  });

  test("a video does not start by itself while it is not known that a phone with it is connected", async () => {
    const video = fakeVideo(document);
    // The backend leaves `holders` out while it cannot tell yet.
    const { holders: _unknown, ...photo } = videoPhoto({ here: false });
    const open = viewer().openVideoFor(photo);
    open.joinElement(video.element);
    await Promise.resolve();
    expect({ calls: video.calls, state: open.actor.snapshot().path[0] }).toEqual({
      calls: [],
      state: "poster",
    });
  });

  test.each([undefined, "on", "off"])(
    "after refused starts the play button is back, and its press has sound unless the choice is off (saved choice: %s)",
    async (saved) => {
      if (saved !== undefined) localStorage.setItem(SOUND_KEY, saved);
      const video = fakeVideo(document);
      const open = viewer().openVideoFor(videoPhoto({ here: false }));
      open.joinElement(video.element);
      video.refusePlayWith("NotAllowedError");
      await new Promise((resolve) => setTimeout(resolve, 0));
      // Refused for good: the poster is where the video waits for a press.
      const refused = open.actor.snapshot().path[0];
      video.refusePlayWith("");
      open.play();
      expect({
        refused,
        pressed: open.actor.snapshot().path[0],
        isMuted: video.element.muted,
      }).toEqual({ refused: "poster", pressed: "fetchingVideo", isMuted: saved === "off" });
    },
  );
});

describe("a video that started itself, when the phone goes to mobile data", () => {
  const SRC = "src http://phone.test/a";

  interface PhoneDevice {
    format: string;
    mayFetch: boolean;
    networkListeners: (() => void)[];
  }

  interface WatchingOptions {
    mayFetch?: boolean;
  }

  interface SeenOptions {
    /** How many calls were made before the part to look at. */
    after: number;
  }

  interface GoesOn {
    name: string;
    facts: VideoFacts;
    mayFetch: boolean;
    act: (watched: Watching) => void;
    report?: "stillAllowed";
  }

  beforeEach(() => {
    vi.useFakeTimers();
  });

  /** A video on a phone that may or may not fetch it unasked, joined; it starts itself when it may. */
  async function watching(facts: VideoFacts, options: WatchingOptions = {}) {
    const { mayFetch = true } = options;
    const device: PhoneDevice = { format: "probably", mayFetch, networkListeners: [] };
    const videos = viewer(device);
    const video = fakeVideo(document);
    const open = videos.openVideoFor(videoPhoto(facts));
    open.joinElement(video.element);
    await Promise.resolve();
    return { device, videos, video, open, element: video.element };
  }
  type Watching = Awaited<ReturnType<typeof watching>>;

  function goToMobileData(device: PhoneDevice): void {
    device.mayFetch = false;
    for (const listener of device.networkListeners) listener();
  }

  /** Reports a connection on which the video may be fetched. */
  function goToWifi(device: PhoneDevice): void {
    device.mayFetch = true;
    for (const listener of device.networkListeners) listener();
  }

  function seen(watched: Watching, options: SeenOptions) {
    return {
      state: watched.open.actor.snapshot().path[0],
      hasSrc: watched.element.hasAttribute("src"),
      calls: watched.video.calls.slice(options.after),
    };
  }

  /** Stopped: the source is dropped, and the poster is shown. */
  const stopped = { state: "poster", hasSrc: false, calls: ["pause", "load"] };

  test("while playing at 12 s, it stops, and a press on play loads it again at 12 s", async () => {
    const watched = await watching({ here: false });
    Object.defineProperty(watched.element, "videoWidth", { value: 720 });
    watched.video.emit("playing");
    watched.element.currentTime = 12;
    watched.video.emit("timeupdate");
    const mark = watched.video.calls.length;
    goToMobileData(watched.device);
    expect(seen(watched, { after: mark })).toEqual(stopped);
    watched.open.play();
    expect(seen(watched, { after: mark })).toEqual({
      state: "fetchingVideo",
      hasSrc: true,
      calls: ["pause", "load", SRC, "play"],
    });
    watched.video.emit("loadedmetadata");
    expect(watched.element.currentTime).toBe(12);
  });

  test("while paused, it stops", async () => {
    const watched = await watching({ here: false });
    Object.defineProperty(watched.element, "videoWidth", { value: 720 });
    watched.video.emit("playing");
    watched.element.pause();
    watched.video.emit("pause");
    const mark = watched.video.calls.length;
    goToMobileData(watched.device);
    expect(seen(watched, { after: mark })).toEqual(stopped);
  });

  test("a fetch that failed on Wi-Fi stops when mobile data is reported during the wait for the retry, and is not tried again", async () => {
    const watched = await watching({ here: false });
    watched.video.fail(2);
    await vi.advanceTimersByTimeAsync(0);
    const mark = watched.video.calls.length;
    goToMobileData(watched.device);
    expect(seen(watched, { after: mark })).toEqual(stopped);
    await vi.advanceTimersByTimeAsync(120_000);
    expect(seen(watched, { after: mark })).toEqual(stopped);
  });

  test("when mobile data was not reported, a fetch that fails stops and is not tried again", async () => {
    const watched = await watching({ here: false });
    const mark = watched.video.calls.length;
    watched.device.mayFetch = false;
    watched.video.fail(2);
    await vi.advanceTimersByTimeAsync(0);
    expect(seen(watched, { after: mark })).toEqual(stopped);
    await vi.advanceTimersByTimeAsync(120_000);
    expect(seen(watched, { after: mark })).toEqual(stopped);
  });

  test("a fetch that failed on Wi-Fi stops when a holder returns on mobile data, and is not tried again", async () => {
    const watched = await watching({ here: false });
    watched.video.fail(2);
    await vi.advanceTimersByTimeAsync(0);
    watched.device.mayFetch = false;
    const mark = watched.video.calls.length;
    watched.videos.photoRefreshed(videoPhoto({ here: false, isFriendConnected: true }));
    await vi.advanceTimersByTimeAsync(0);
    expect(seen(watched, { after: mark })).toEqual(stopped);
    await vi.advanceTimersByTimeAsync(120_000);
    expect(seen(watched, { after: mark })).toEqual(stopped);
  });

  test("back on Wi-Fi after a stop, a returning holder and 120 s do not start it again", async () => {
    const watched = await watching({ here: false });
    goToMobileData(watched.device);
    const mark = watched.video.calls.length;
    goToWifi(watched.device);
    watched.videos.photoRefreshed(videoPhoto({ here: false, isFriendConnected: true }));
    await vi.advanceTimersByTimeAsync(120_000);
    expect(seen(watched, { after: mark })).toEqual({ state: "poster", hasSrc: false, calls: [] });
  });

  const notStopped: GoesOn[] = [
    {
      name: "after a press on play",
      facts: { here: false },
      mayFetch: false,
      act: (watched) => watched.open.play(),
    },
    {
      name: "after the speaker button turned the sound on",
      facts: { here: false },
      mayFetch: true,
      act: (watched) => watched.open.turnSoundOn(),
    },
    {
      name: "after an unmute in the video's own controls",
      facts: { here: false },
      mayFetch: true,
      act: (watched) => {
        Object.defineProperty(watched.element, "readyState", { value: 4 });
        watched.element.muted = false;
        watched.video.emit("volumechange");
      },
    },
    {
      name: "after a pause and the device's own play button",
      facts: { here: false },
      mayFetch: true,
      act: (watched) => {
        watched.element.pause();
        watched.video.emit("pause");
        watched.element.play();
        watched.video.emit("play");
      },
    },
    {
      name: "for a video wholly on this phone",
      facts: { here: true },
      mayFetch: true,
      act: () => {},
    },
    {
      name: "for a video that became whole meanwhile",
      facts: { here: false },
      mayFetch: true,
      act: (watched) => watched.videos.photoRefreshed(videoPhoto({ here: true })),
    },
    {
      name: "when the report still allows it",
      facts: { here: false },
      mayFetch: true,
      act: () => {},
      report: "stillAllowed",
    },
  ];

  test.each(notStopped)(
    "$name, it is not stopped by a report of mobile data",
    async ({ facts, mayFetch, act, report }) => {
      const watched = await watching(facts, { mayFetch });
      act(watched);
      const before = {
        state: watched.open.actor.snapshot().path[0],
        hasSrc: watched.element.hasAttribute("src"),
      };
      expect(before.hasSrc).toBe(true);
      const mark = watched.video.calls.length;
      if (report === "stillAllowed") {
        goToWifi(watched.device);
      } else {
        goToMobileData(watched.device);
      }
      expect(seen(watched, { after: mark })).toEqual({ ...before, calls: [] });
    },
  );

  test("a pressed video whose fetch then fails on mobile data is tried again after the wait", async () => {
    const watched = await watching({ here: false }, { mayFetch: false });
    watched.open.play();
    goToMobileData(watched.device);
    const mark = watched.video.calls.length;
    watched.video.fail(2);
    await vi.advanceTimersByTimeAsync(0);
    expect(seen(watched, { after: mark })).toEqual({
      state: "holderDropped",
      hasSrc: true,
      calls: [],
    });
    await vi.advanceTimersByTimeAsync(1_000);
    expect(seen(watched, { after: mark })).toEqual({
      state: "fetchingVideo",
      hasSrc: true,
      calls: [SRC, "play"],
    });
  });

  test("a video opened behind a hidden page does not start when its element is joined again on mobile data", async () => {
    Object.defineProperty(document, "visibilityState", { value: "hidden", configurable: true });
    const { device, open } = await watching({ here: false });
    Reflect.deleteProperty(document, "visibilityState");
    goToMobileData(device);
    const next = fakeVideo(document);
    open.joinElement(next.element);
    await Promise.resolve();
    expect(next.calls).toEqual([]);
  });

  test("a video that waits for its phone in an element joined again is not loaded when that phone is back", async () => {
    const { device, videos, open } = await watching({ here: false });
    videos.photoRefreshed(videoPhoto({ here: false, isFriendConnected: false }));
    await vi.advanceTimersByTimeAsync(2_000);
    const waiting = open.actor.snapshot().path[0];
    const next = fakeVideo(document);
    open.joinElement(next.element);
    goToMobileData(device);
    videos.photoRefreshed(videoPhoto({ here: false, isFriendConnected: true }));
    const state = open.actor.snapshot().path[0];
    expect({ waiting, state, calls: next.calls }).toEqual({
      waiting: "holderDropped",
      state: "poster",
      calls: [],
    });
  });

  test("a start with sound that is refused just after the stop is not tried again, and stays unmuted", async () => {
    localStorage.setItem(SOUND_KEY, "on");
    const device: PhoneDevice = { format: "probably", mayFetch: true, networkListeners: [] };
    const video = fakeVideo(document);
    video.refusePlayWith("NotAllowedError");
    const open = viewer(device).openVideoFor(videoPhoto({ here: false }));
    open.joinElement(video.element);
    // Ends before the refusal is told.
    queueMicrotask(() => goToMobileData(device));
    await vi.advanceTimersByTimeAsync(0);
    expect({ calls: video.calls, isMuted: video.element.muted }).toEqual({
      calls: [SRC, "play", "pause", "load"],
      isMuted: false,
    });
  });

  test("after a stop, a press on play has sound when no choice is saved", async () => {
    const watched = await watching({ here: false });
    goToMobileData(watched.device);
    watched.open.play();
    expect({
      isMuted: watched.element.muted,
      saved: localStorage.getItem(SOUND_KEY) ?? undefined,
    }).toEqual({ isMuted: false, saved: undefined });
  });

  test("after a stop, a press on play has sound and the speaker button leaves", async () => {
    const { device, video, element, open } = await watching({ here: false });
    goToMobileData(device);
    open.play();
    // A new load drops the browser's `volumechange` of the press, so none comes.
    video.emit("loadedmetadata");
    const { isSoundOff } = open.actor.snapshot().context;
    expect({ isMuted: element.muted, isSoundOff }).toEqual({ isMuted: false, isSoundOff: false });
  });
});

describe("the sound choice for every video", () => {
  afterEach(() => {
    localStorage.clear();
  });

  function savedChoice(): string | undefined {
    return localStorage.getItem(SOUND_KEY) ?? undefined;
  }

  /** Joins a video on this phone to the viewer, with its length known so the browser's mute counts. */
  async function joinedHere(id = "a") {
    const video = fakeVideo(document);
    Object.defineProperty(video.element, "readyState", { value: 4 });
    const open = viewer().openVideoFor(videoPhoto({ id, here: true }));
    open.joinElement(video.element);
    await Promise.resolve();
    return { ...video, open };
  }

  /** Lets the refusals and their retries settle. */
  function settle(): Promise<void> {
    return new Promise((resolve) => setTimeout(resolve, 0));
  }

  test("without a choice, a video starts muted, a press on play has sound, and nothing is saved", async () => {
    const { element, open } = await joinedHere();
    const wasMuted = element.muted;
    open.play();
    expect({ wasMuted, isMuted: element.muted, saved: savedChoice() }).toEqual({
      wasMuted: true,
      isMuted: false,
      saved: undefined,
    });
  });

  test("a choice of off keeps a video muted through a press on play", async () => {
    localStorage.setItem(SOUND_KEY, "off");
    const { element, open, emit } = await joinedHere();
    Object.defineProperty(element, "videoWidth", { value: 720 });
    const wasMuted = element.muted;
    open.play();
    emit("volumechange");
    expect({
      wasMuted,
      isMuted: element.muted,
      isSoundOff: open.actor.snapshot().context.isSoundOff,
    }).toEqual({
      wasMuted: true,
      isMuted: true,
      isSoundOff: true,
    });
  });

  test("a choice of on starts a video by itself with sound", async () => {
    localStorage.setItem(SOUND_KEY, "on");
    const { calls, element } = await joinedHere();
    expect({ calls, isMuted: element.muted }).toEqual({
      calls: ["src http://phone.test/a", "play"],
      isMuted: false,
    });
  });

  test("the speaker button saves on, so the next video starts with sound", async () => {
    const first = await joinedHere("a");
    first.open.turnSoundOn();
    first.emit("volumechange");
    const next = await joinedHere("b");
    expect({ saved: savedChoice(), isMuted: next.element.muted }).toEqual({
      saved: "on",
      isMuted: false,
    });
  });

  test("a mute in the video's own controls saves off, so the next video starts muted", async () => {
    const first = await joinedHere("a");
    first.emit("volumechange");
    first.open.play();
    first.emit("volumechange");
    first.element.muted = true;
    first.emit("volumechange");
    const next = await joinedHere("b");
    expect({ saved: savedChoice(), isMuted: next.element.muted }).toEqual({
      saved: "off",
      isMuted: true,
    });
  });

  test("an unmute in the video's own controls saves on", async () => {
    localStorage.setItem(SOUND_KEY, "off");
    const { element, emit } = await joinedHere();
    emit("volumechange");
    element.muted = false;
    emit("volumechange");
    expect(savedChoice()).toBe("on");
  });

  test("a change before the length is known saves nothing", async () => {
    const video = fakeVideo(document);
    const open = viewer().openVideoFor(videoPhoto({ id: "a", here: true }));
    open.joinElement(video.element);
    await Promise.resolve();
    video.element.muted = true;
    video.emit("volumechange");
    expect({ saved: savedChoice(), isMuted: video.element.muted }).toEqual({
      saved: undefined,
      isMuted: true,
    });
  });

  test("a start by itself and a press on play save nothing", async () => {
    const { element, emit, open } = await joinedHere();
    emit("volumechange");
    open.play();
    emit("volumechange");
    expect({ isMuted: element.muted, saved: savedChoice() }).toEqual({
      isMuted: false,
      saved: undefined,
    });
  });

  test("a refused start with sound mutes once, tries again, and saves nothing", async () => {
    localStorage.setItem(SOUND_KEY, "on");
    const video = fakeVideo(document);
    Object.defineProperty(video.element, "readyState", { value: 4 });
    const play = video.element.play;
    let refusals = 1;
    video.element.play = () => {
      if (refusals === 0) return play();
      refusals -= 1;
      video.calls.push("play");
      return Promise.reject(new DOMException("refused", "NotAllowedError"));
    };
    const open = viewer().openVideoFor(videoPhoto({ here: true }));
    open.joinElement(video.element);
    await settle();
    expect({
      calls: video.calls,
      isMuted: video.element.muted,
      isSoundOff: open.actor.snapshot().context.isSoundOff,
      saved: savedChoice(),
    }).toEqual({
      calls: ["src http://phone.test/a", "play", "play"],
      isMuted: true,
      isSoundOff: true,
      saved: "on",
    });
  });

  test("a start with sound that is refused again goes back to the poster", async () => {
    localStorage.setItem(SOUND_KEY, "on");
    const video = fakeVideo(document);
    Object.defineProperty(video.element, "readyState", { value: 4 });
    video.refusePlayWith("NotAllowedError");
    const open = viewer().openVideoFor(videoPhoto({ here: true }));
    open.joinElement(video.element);
    await settle();
    expect({ calls: video.calls, saved: savedChoice() }).toEqual({
      calls: ["src http://phone.test/a", "play", "play", "pause"],
      saved: "on",
    });
  });

  test("a press on play that is refused after a refused start pauses, with the device's controls", async () => {
    const video = fakeVideo(document);
    const open = viewer().openVideoFor(videoPhoto({ here: false }));
    open.joinElement(video.element);
    video.refusePlayWith("NotAllowedError");
    await settle();
    open.play();
    await settle();
    expect(open.actor.snapshot().path[0]).toBe("paused");
  });

  test("a saved off mutes a video on another phone at join, and a press on play keeps it silent", async () => {
    localStorage.setItem(SOUND_KEY, "off");
    const video = fakeVideo(document);
    const open = viewer().openVideoFor(videoPhoto({ here: false }));
    open.joinElement(video.element);
    await Promise.resolve();
    const atJoin = video.element.muted;
    open.play();
    await settle();
    expect({
      atJoin,
      afterPress: video.element.muted,
      isSoundOff: open.actor.snapshot().context.isSoundOff,
    }).toEqual({ atJoin: true, afterPress: true, isSoundOff: true });
  });

  test("a saved off mutes a video on this phone at join when motion is reduced, and a press keeps it silent", async () => {
    localStorage.setItem(SOUND_KEY, "off");
    const video = fakeVideo(document);
    const device = { format: "probably", isMotionReduced: true };
    const open = viewer(device).openVideoFor(videoPhoto({ here: true }));
    open.joinElement(video.element);
    await Promise.resolve();
    const atJoin = video.element.muted;
    open.play();
    await settle();
    expect({
      atJoin,
      afterPress: video.element.muted,
      isSoundOff: open.actor.snapshot().context.isSoundOff,
    }).toEqual({ atJoin: true, afterPress: true, isSoundOff: true });
  });

  test("a saved off mutes the element that replaces one on an open video", async () => {
    localStorage.setItem(SOUND_KEY, "off");
    const open = viewer().openVideoFor(videoPhoto({ here: false }));
    open.joinElement(fakeVideo(document).element);
    const next = fakeVideo(document);
    open.joinElement(next.element);
    await Promise.resolve();
    expect({
      isMuted: next.element.muted,
      isSoundOff: open.actor.snapshot().context.isSoundOff,
    }).toEqual({ isMuted: true, isSoundOff: true });
  });

  test("a mute in a video's own controls is saved when the start's mute event was dropped", async () => {
    const { element, emit, open } = await joinedHere("a");
    // The press loads the video, which drops the start's mute event; the press's unmute is ours.
    open.play();
    element.muted = true;
    emit("volumechange");
    expect(savedChoice()).toBe("off");
  });

  test("a video opened after a mute in its own controls starts muted", async () => {
    const first = await joinedHere("a");
    first.open.play();
    first.element.muted = true;
    first.emit("volumechange");
    const next = await joinedHere("b");
    expect(next.element.muted).toBe(true);
  });

  test("an unmute in a video's own controls is saved when the start's mute event was dropped", async () => {
    localStorage.setItem(SOUND_KEY, "off");
    const first = await joinedHere("a");
    first.element.muted = false;
    first.emit("volumechange");
    const next = await joinedHere("b");
    expect({ saved: savedChoice(), isMuted: next.element.muted }).toEqual({
      saved: "on",
      isMuted: false,
    });
  });

  test("a mute in a video's own controls is saved after the browser unmuted it silently while loading", async () => {
    const { element, emit } = await joinedHere("a");
    element.muted = false;
    emit("loadedmetadata");
    element.muted = true;
    emit("volumechange");
    expect(savedChoice()).toBe("off");
  });

  test("an unmute by the browser while loading saves nothing, and the speaker button leaves", async () => {
    const { element, emit, open } = await joinedHere("a");
    element.muted = false;
    emit("loadedmetadata");
    expect({ saved: savedChoice(), isSoundOff: open.actor.snapshot().context.isSoundOff }).toEqual({
      saved: undefined,
      isSoundOff: false,
    });
  });

  test("a volume level change alone saves nothing", async () => {
    const { element, emit } = await joinedHere();
    emit("volumechange");
    element.volume = 0.5;
    emit("volumechange");
    expect(savedChoice()).toBeUndefined();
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

describe("a video on another phone, when this person's computer is connected", () => {
  const noPhone = { here: false, isFriendConnected: false };

  function joinedViewer(device: Device) {
    const video = fakeVideo(document);
    const open = viewer(device).openVideoFor(videoPhoto(noPhone));
    open.joinElement(video.element);
    return { open, video };
  }

  test("play tries to fetch it when the computer is connected and no other phone is", () => {
    const { open } = joinedViewer({ format: "probably", ownComputerOnline: true });
    open.play();
    expect(open.actor.snapshot().path[0]).toBe("fetchingVideo");
  });

  test("opening it does not start a download from the computer by itself", () => {
    const { open, video } = joinedViewer({ format: "probably", ownComputerOnline: true });
    expect({ state: open.actor.snapshot().path[0], calls: video.calls }).toEqual({
      state: "poster",
      calls: [],
    });
  });

  test("play says nobody has it when no computer is connected", () => {
    const { open } = joinedViewer({ format: "probably", ownComputerOnline: false });
    open.play();
    expect(open.actor.snapshot().path[0]).toBe("nobodyHasIt");
  });

  test("a removed video stays nobody-has-it even when the computer is connected", () => {
    const removed: Photo = {
      ...videoPhoto(noPhone),
      holders: { kind: "removed", here: false },
    };
    const video = fakeVideo(document);
    const open = viewer({ format: "probably", ownComputerOnline: true }).openVideoFor(removed);
    open.joinElement(video.element);
    open.play();
    expect(open.actor.snapshot().path[0]).toBe("nobodyHasIt");
  });

  test("when the computer comes online while the viewer is open, play works on the next press", () => {
    const listeners: (() => void)[] = [];
    const device: Device = {
      format: "probably",
      ownComputerOnline: false,
      computerListeners: listeners,
    };
    const { open } = joinedViewer(device);
    open.play();
    const before = open.actor.snapshot().path;
    device.ownComputerOnline = true;
    for (const listener of listeners) listener();
    const after = open.actor.snapshot().path;
    open.play();
    expect({ before, after, next: open.actor.snapshot().path }).toEqual({
      before: ["nobodyHasIt"],
      after: ["poster"],
      next: ["fetchingVideo"],
    });
  });

  test("a computer that goes offline while play waits is told so after the drop time", () => {
    vi.useFakeTimers();
    const listeners: (() => void)[] = [];
    const device: Device = {
      format: "probably",
      ownComputerOnline: true,
      computerListeners: listeners,
    };
    const { open } = joinedViewer(device);
    open.play();
    device.ownComputerOnline = false;
    for (const listener of listeners) listener();
    const justAfter = open.actor.snapshot().path;
    vi.advanceTimersByTime(2000);
    expect({ justAfter, later: open.actor.snapshot().path }).toEqual({
      justAfter: ["fetchingVideo"],
      later: ["holderDropped"],
    });
  });

  test("repeated reads of the computers with no change do not restart a wait", async () => {
    const listeners: (() => void)[] = [];
    const device: Device = {
      format: "probably",
      ownComputerOnline: true,
      computerListeners: listeners,
    };
    const { open, video } = joinedViewer(device);
    open.play();
    video.fail(2);
    await new Promise((resolve) => setTimeout(resolve, 0));
    const dropped = open.actor.snapshot().path;
    for (let read = 0; read < 3; read++) for (const listener of listeners) listener();
    expect({ dropped, later: open.actor.snapshot().path }).toEqual({
      dropped: ["holderDropped"],
      later: ["holderDropped"],
    });
  });

  test("with the computer connected but no bytes arriving, play waits as holder dropped", async () => {
    const { open, video } = joinedViewer({ format: "probably", ownComputerOnline: true });
    open.play();
    video.fail(2);
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(open.actor.snapshot().path[0]).toBe("holderDropped");
  });
});
