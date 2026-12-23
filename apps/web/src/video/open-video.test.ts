// @vitest-environment happy-dom
import { describe, expect, test } from "vite-plus/test";
import { fakeVideo, type VideoFacts, videoPhoto } from "./fake-video";
import { openVideos } from "./open-video";

const NOW = 1000;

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
  const { actor } = viewer(device).openVideoFor({ photo: videoPhoto(facts), now: NOW });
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
    const first = videos.openVideoFor({ photo: videoPhoto(), now: NOW });
    expect(videos.openVideoFor({ photo: videoPhoto(), now: NOW })).toBe(first);
  });
});

describe("an open video", () => {
  test("stops when another one opens", () => {
    const videos = viewer();
    const video = fakeVideo(document);
    videos.openVideoFor({ photo: videoPhoto(), now: NOW }).joinElement(video.element);
    videos.openVideoFor({ photo: videoPhoto({ id: "b" }), now: NOW });
    expect(video.calls).toEqual(["pause", "load"]);
  });

  test("stops when the viewer closes, and the next one starts fresh", () => {
    const videos = viewer();
    const video = fakeVideo(document);
    const first = videos.openVideoFor({ photo: videoPhoto(), now: NOW });
    first.joinElement(video.element);
    first.play();
    videos.closeVideo();
    const second = videos.openVideoFor({ photo: videoPhoto(), now: NOW });
    expect({ calls: video.calls, next: second.actor.snapshot().path[0] }).toEqual({
      calls: ["src http://phone.test/a", "play", "pause", "load"],
      next: "poster",
    });
  });

  test("waits when the friend's phone leaves and goes on when it is back", () => {
    const videos = viewer();
    const open = videos.openVideoFor({ photo: videoPhoto(), now: NOW });
    open.joinElement(fakeVideo(document).element);
    open.play();
    const states = [true, false, true].map((isFriendConnected) => {
      videos.photoRefreshed({ photo: videoPhoto({ isFriendConnected }), now: NOW });
      return open.actor.snapshot().path[0];
    });
    expect(states).toEqual(["fetchingVideo", "holderDropped", "fetchingVideo"]);
  });

  test("needs nobody once this phone holds the whole video", () => {
    const videos = viewer();
    const open = videos.openVideoFor({ photo: videoPhoto(), now: NOW });
    open.play();
    videos.photoRefreshed({
      photo: videoPhoto({ here: true, isFriendConnected: false }),
      now: NOW,
    });
    expect(open.actor.snapshot().context.held).toBe(true);
  });

  test("ignores news about another photo", () => {
    const videos = viewer();
    const open = videos.openVideoFor({ photo: videoPhoto(), now: NOW });
    videos.photoRefreshed({ photo: videoPhoto({ id: "b", isFriendConnected: false }), now: NOW });
    expect(open.actor.snapshot().context.holderConnected).toBe(true);
  });
});
