// @vitest-environment happy-dom
import { afterEach, describe, expect, test, vi } from "vite-plus/test";
import { videoPlayerEvents, videoPlayerMachine } from "../machines/video/player-machine";
import { type FakeVideo, fakeVideo } from "./fake-video";
import {
  type AttachedVideo,
  attachVideo,
  type FetchPart,
  type StartRefusal,
} from "./video-element";

const URL_OF_VIDEO = "http://phone.test/video";

const opened: AttachedVideo[] = [];

function respond(status: number): Promise<Response> {
  return Promise.resolve(new Response(undefined, { status }));
}

/** A video joined to a player whose holder is connected. */
function attach(answer: FetchPart = () => respond(206)) {
  const video = fakeVideo(document);
  const asked: RequestInit[] = [];
  const actor = videoPlayerMachine.create({ holderConnected: true });
  const attached = attachVideo({
    video: video.element,
    actor,
    url: URL_OF_VIDEO,
    fetchPart: (url, init) => {
      asked.push(init);
      return answer(url, init);
    },
  });
  opened.push(attached);
  return { video, asked, actor, attached, state: () => actor.snapshot().path[0] };
}

/** The same, playing at this many seconds. */
function attachPlayingAt(seconds: number, fetchPart?: FetchPart) {
  const player = attach(fetchPart);
  player.attached.play();
  player.video.emit("playing");
  player.video.element.currentTime = seconds;
  player.video.emit("timeupdate");
  return player;
}

/** WebKit on Linux after a jump: it has the next picture but reports readyState 2, and never `playing`. */
function attachJumpedTo(seconds: number) {
  const player = attachPlayingAt(5);
  Object.defineProperty(player.video.element, "readyState", { value: 2 });
  player.video.element.currentTime = seconds;
  for (const name of ["seeking", "waiting", "seeked"]) {
    player.video.emit(name);
  }
  return player;
}

interface ClockRun {
  seconds: number;
}

/** The clock runs for this many seconds, reported once a second. */
function runClock(video: FakeVideo, options: ClockRun): void {
  for (let count = 0; count < options.seconds; count += 1) {
    vi.advanceTimersByTime(1_000);
    video.element.currentTime += 1;
    video.emit("timeupdate");
  }
}

/** A phone whose answer about the first byte comes when the test says so. */
function answerLater() {
  let send = (_answer: Response): void => {};
  const answer = new Promise<Response>((resolve) => {
    send = resolve;
  });
  return {
    fetchPart: () => answer,
    async sendNoSpace() {
      send(new Response(undefined, { status: 507 }));
      await new Promise((resolve) => setTimeout(resolve, 0));
    },
  };
}

/** A headphone button or the lock screen starts the element itself. */
function playByDevice(video: FakeVideo): void {
  void video.element.play();
  video.emit("play");
}

function loadsOf(video: FakeVideo): number {
  return video.calls.filter((call) => call.startsWith("src")).length;
}

/** Puts the video in full screen until the test ends, and counts how often it is left. */
function countFullScreenExits(video: FakeVideo): () => number {
  let exits = 0;
  Object.defineProperty(document, "fullscreenElement", {
    configurable: true,
    value: video.element,
  });
  Object.defineProperty(document, "exitFullscreen", {
    configurable: true,
    value: () => {
      exits += 1;
    },
  });
  return () => exits;
}

afterEach(() => {
  Reflect.deleteProperty(document, "fullscreenElement");
  Reflect.deleteProperty(document, "exitFullscreen");
  for (const attached of opened.splice(0)) {
    attached.detach();
  }
});

describe("a video element joined to the player", () => {
  test("has no source and asks for nothing before play", () => {
    const { video, asked } = attach();
    expect(video.element.hasAttribute("src")).toBe(false);
    expect({ calls: video.calls, asked }).toEqual({ calls: [], asked: [] });
  });

  test("loads and plays inside the press", () => {
    const { video, attached } = attach();
    attached.play();
    expect(video.calls).toEqual([`src ${URL_OF_VIDEO}`, "play"]);
  });

  test("goes back to paused when the browser refuses to play without a press", async () => {
    const { video, attached, state } = attach();
    video.refusePlayWith("NotAllowedError");
    attached.play();
    await vi.waitFor(() => expect(state()).toBe("paused"));
  });

  test("goes on loading when a newer load cuts the first play off", async () => {
    const { video, attached, state } = attach();
    video.refusePlayWith("AbortError");
    attached.play();
    await Promise.resolve();
    expect(state()).toBe("fetchingVideo");
  });

  test("pauses and plays again without loading again", () => {
    const { video, attached, actor } = attachPlayingAt(5);
    actor.send(videoPlayerEvents.pausePressed.create());
    attached.play();
    expect(video.calls).toEqual([`src ${URL_OF_VIDEO}`, "play", "pause", "play"]);
  });

  test("follows the device's own pause and play", () => {
    const { video, state } = attachPlayingAt(5);
    video.element.pause();
    video.emit("pause");
    expect(state()).toBe("paused");
    void video.element.play();
    video.emit("play");
    video.emit("playing");
    expect(state()).toBe("playing");
  });

  test("ignores a pause that is reported late, when it already plays again", () => {
    const { video, state } = attachPlayingAt(5);
    video.emit("pause");
    expect(state()).toBe("playing");
  });

  test("shows it is fetching when it runs out of video", () => {
    const { video, state } = attachPlayingAt(5);
    video.emit("waiting");
    expect(state()).toBe("fetchingVideo");
  });

  test("keeps trying a failed fetch by itself, at the same place", () => {
    vi.useFakeTimers();
    const { video, actor, state } = attachPlayingAt(42);
    actor.send(videoPlayerEvents.holdersChanged.create({ connected: true }));
    video.fail(2);
    expect(state()).toBe("holderDropped");
    vi.advanceTimersByTime(1_000);
    expect({ state: state(), at: actor.snapshot().context.position }).toEqual({
      state: "fetchingVideo",
      at: 42,
    });
    for (let count = 0; count < 20; count += 1) {
      if (state() === "fetchingVideo") video.fail(2);
      vi.advanceTimersByTime(30_000);
    }
    const before = loadsOf(video);
    video.fail(2);
    vi.advanceTimersByTime(29_999);
    expect([state(), loadsOf(video) - before]).toEqual(["holderDropped", 0]);
    vi.advanceTimersByTime(1);
    expect([state(), loadsOf(video) - before]).toEqual(["fetchingVideo", 1]);
    vi.useRealTimers();
  });

  test("stops waiting when no data comes for 20 seconds, and tries again by itself", () => {
    vi.useFakeTimers();
    const { video, attached, actor, state } = attach();
    attached.play();
    vi.advanceTimersByTime(19_999);
    expect(state()).toBe("fetchingVideo");
    vi.advanceTimersByTime(1);
    expect([state(), actor.snapshot().context.isSlow]).toEqual(["holderDropped", true]);
    vi.advanceTimersByTime(1_000);
    expect([state(), loadsOf(video)]).toEqual(["fetchingVideo", 2]);
    vi.useRealTimers();
  });

  test("never cuts off a slow link that still brings data", () => {
    vi.useFakeTimers();
    const { video, attached, actor, state } = attach();
    attached.play();
    for (let count = 0; count < 40; count += 1) {
      vi.advanceTimersByTime(15_000);
      video.emit("progress");
    }
    expect([state(), loadsOf(video)]).toEqual(["fetchingVideo", 1]);
    expect(actor.snapshot().context.isSlow).toBe(false);
    vi.useRealTimers();
  });

  test("goes on with the same load when data comes again before the next try", () => {
    vi.useFakeTimers();
    const { video, attached, state } = attach();
    attached.play();
    vi.advanceTimersByTime(20_000);
    video.emit("progress");
    vi.advanceTimersByTime(1_000);
    expect([state(), loadsOf(video)]).toEqual(["fetchingVideo", 1]);
    video.emit("playing");
    vi.advanceTimersByTime(60_000);
    expect([state(), loadsOf(video)]).toEqual(["playing", 1]);
    vi.useRealTimers();
  });

  test("leaves a video alone that has enough data to play", () => {
    vi.useFakeTimers();
    const { video, attached, state } = attach();
    Object.defineProperty(video.element, "readyState", { value: 3 });
    attached.play();
    vi.advanceTimersByTime(60_000);
    expect([state(), loadsOf(video)]).toEqual(["fetchingVideo", 1]);
    vi.useRealTimers();
  });

  test("plays while the clock moves, though the browser never says so after a jump", () => {
    vi.useFakeTimers();
    const { video, actor, state } = attachJumpedTo(175);
    expect(state()).toBe("fetchingVideo");
    runClock(video, { seconds: 1 });
    expect(state()).toBe("playing");
    runClock(video, { seconds: 44 });
    expect([state(), loadsOf(video)]).toEqual(["playing", 1]);
    expect(actor.snapshot().context.position).toBe(220);
    vi.useRealTimers();
  });

  test("notices a link that drops while only the clock said that the video plays", () => {
    vi.useFakeTimers();
    const { video, actor, state } = attachJumpedTo(175);
    runClock(video, { seconds: 10 });
    vi.advanceTimersByTime(2_000);
    expect(state()).toBe("fetchingVideo");
    vi.advanceTimersByTime(20_000);
    expect([state(), actor.snapshot().context.isSlow]).toEqual(["holderDropped", true]);
    vi.advanceTimersByTime(1_000);
    video.emit("loadedmetadata");
    expect([loadsOf(video), video.element.currentTime]).toEqual([2, 185]);
    vi.useRealTimers();
  });

  test("does not take the jump itself for a clock that moves", () => {
    vi.useFakeTimers();
    const { video, state } = attachJumpedTo(175);
    video.emit("timeupdate");
    expect(state()).toBe("fetchingVideo");
    vi.advanceTimersByTime(20_000);
    expect(state()).toBe("holderDropped");
    vi.useRealTimers();
  });

  test("goes on at the jump when the jump never lands and the video is loaded again", () => {
    vi.useFakeTimers();
    const { video } = attachPlayingAt(5);
    video.element.currentTime = 175;
    video.emit("seeking");
    video.emit("waiting");
    vi.advanceTimersByTime(21_000);
    expect(loadsOf(video)).toBe(2);
    video.element.currentTime = 0;
    video.emit("loadedmetadata");
    expect(video.element.currentTime).toBe(175);
    vi.useRealTimers();
  });

  test("notices a jump that never lands though the browser says nothing", () => {
    vi.useFakeTimers();
    const { video, state } = attachPlayingAt(5);
    // While it seeks, WebKit still reports the readiness of the place it came from.
    Object.defineProperty(video.element, "readyState", { value: 4 });
    Object.defineProperty(video.element, "seeking", { value: true });
    video.element.currentTime = 175;
    video.emit("seeking");
    vi.advanceTimersByTime(2_000);
    expect(state()).toBe("fetchingVideo");
    vi.advanceTimersByTime(20_000);
    expect(state()).toBe("holderDropped");
    vi.advanceTimersByTime(1_000);
    video.emit("loadedmetadata");
    expect([loadsOf(video), video.element.currentTime]).toEqual([2, 175]);
    vi.useRealTimers();
  });

  test("keeps the load that plays again before the next try, when it runs out of video soon after", () => {
    vi.useFakeTimers();
    const { video, state } = attachJumpedTo(175);
    vi.advanceTimersByTime(20_000);
    expect(state()).toBe("holderDropped");
    video.element.currentTime += 0.5;
    video.emit("timeupdate");
    expect(state()).toBe("playing");
    vi.advanceTimersByTime(2_000);
    expect([state(), loadsOf(video)]).toEqual(["fetchingVideo", 1]);
    vi.advanceTimersByTime(19_999);
    expect([state(), loadsOf(video)]).toEqual(["fetchingVideo", 1]);
    vi.useRealTimers();
  });

  /** The video plays for these seconds, then runs out until it is said to be slow. */
  function playThenRunOut(player: ReturnType<typeof attach>, options: ClockRun): void {
    player.video.emit("playing");
    runClock(player.video, options);
    player.video.emit("waiting");
    vi.advanceTimersByTime(20_000);
    expect(player.state()).toBe("holderDropped");
  }

  /** How many seconds pass before the next try. */
  function waitForTry(player: ReturnType<typeof attach>): number {
    let seconds = 0;
    while (player.state() === "holderDropped" && seconds < 60) {
      vi.advanceTimersByTime(1_000);
      seconds += 1;
    }
    return seconds;
  }

  test("waits longer each time when every load plays for a moment only", () => {
    vi.useFakeTimers();
    const player = attachPlayingAt(5);
    const waits = Array.from({ length: 7 }, () => {
      playThenRunOut(player, { seconds: 2 });
      return waitForTry(player);
    });
    expect(waits).toEqual([1, 2, 4, 8, 16, 30, 30]);
    vi.useRealTimers();
  });

  test("tries again soon once the video has played for a while", () => {
    vi.useFakeTimers();
    const player = attachPlayingAt(5);
    playThenRunOut(player, { seconds: 2 });
    expect(waitForTry(player)).toBe(1);
    playThenRunOut(player, { seconds: 2 });
    expect(waitForTry(player)).toBe(2);
    playThenRunOut(player, { seconds: 20 });
    expect(waitForTry(player)).toBe(1);
    vi.useRealTimers();
  });

  /** WebKit after a jump that landed: the video is there, and the browser says that it is ready. */
  function attachLandedAt(seconds: number) {
    const player = attachPlayingAt(5);
    Object.defineProperty(player.video.element, "readyState", { value: 4 });
    player.video.element.currentTime = seconds;
    for (const name of ["seeking", "waiting", "seeked"]) {
      player.video.emit(name);
    }
    return player;
  }

  test("loads again when a jump lands but the clock stands still", () => {
    vi.useFakeTimers();
    const { video, state } = attachLandedAt(175);
    vi.advanceTimersByTime(20_000);
    expect(state()).toBe("holderDropped");
    vi.advanceTimersByTime(1_000);
    video.emit("loadedmetadata");
    expect([loadsOf(video), video.element.currentTime]).toEqual([2, 175]);
    vi.useRealTimers();
  });

  test("never loads again a landed jump that plays or is paused", () => {
    vi.useFakeTimers();
    const playing = attachLandedAt(175);
    runClock(playing.video, { seconds: 50 });
    expect([playing.state(), loadsOf(playing.video)]).toEqual(["playing", 1]);
    const paused = attachLandedAt(175);
    paused.video.element.pause();
    vi.advanceTimersByTime(60_000);
    expect(loadsOf(paused.video)).toBe(1);
    // The clock is read itself, so a browser that reports it late is left alone too.
    const unsaid = attachLandedAt(175);
    unsaid.video.element.currentTime = 194;
    vi.advanceTimersByTime(60_000);
    expect(loadsOf(unsaid.video)).toBe(1);
    vi.useRealTimers();
  });

  test("goes on at the same place after a failed fetch, and never reports the reset to 0", () => {
    const { video, actor, state } = attachPlayingAt(42);
    video.fail(2);
    expect(state()).toBe("holderDropped");
    video.element.currentTime = 0;
    actor.send(videoPlayerEvents.holdersChanged.create({ connected: true }));
    video.emit("timeupdate");
    expect(actor.snapshot().context.position).toBe(42);
    video.emit("loadedmetadata");
    expect({ at: video.element.currentTime, calls: video.calls.slice(-2) }).toEqual({
      at: 42,
      calls: [`src ${URL_OF_VIDEO}`, "play"],
    });
  });

  test("starts from the poster again after its end", () => {
    const { video, actor, state } = attachPlayingAt(42);
    video.emit("ended");
    expect({ state: state(), position: actor.snapshot().context.position }).toEqual({
      state: "poster",
      position: 0,
    });
  });

  test("leaves full screen at its end", () => {
    const { video } = attachPlayingAt(42);
    const exits = countFullScreenExits(video);
    video.emit("ended");
    expect(exits()).toBe(1);
  });

  test("pauses when the page is left", () => {
    const { state, video } = attachPlayingAt(5);
    window.dispatchEvent(new Event("pagehide"));
    expect(state()).toBe("paused");
    expect(video.element.paused).toBe(true);
  });
});

describe("a video that gives an error", () => {
  test("cannot play when decoding fails", () => {
    const { video, state } = attachPlayingAt(5);
    video.fail(3);
    expect(state()).toBe("cannotPlay");
  });

  test("cannot play, and is silent, when there is sound but no picture", () => {
    const { video, attached, state } = attach();
    Object.defineProperty(video.element, "videoWidth", { value: 0 });
    attached.play();
    video.element.dispatchEvent(new Event("playing"));
    expect(state()).toBe("cannotPlay");
    expect(video.element.paused).toBe(true);
  });

  test("cannot play when the source is refused twice although it is sent", async () => {
    const { video, attached, asked, state } = attach();
    attached.play();
    video.fail(4);
    await vi.waitFor(() => expect(loadsOf(video)).toBe(2));
    expect(state()).toBe("fetchingVideo");
    expect(asked[0].headers).toEqual({ Range: "bytes=0-0" });
    video.fail(4);
    await vi.waitFor(() => expect(state()).toBe("cannotPlay"));
  });

  test("goes on when the phone is back just after the load failed", async () => {
    const { video, state } = attachPlayingAt(12);
    video.fail(4);
    await vi.waitFor(() => expect(loadsOf(video)).toBe(2));
    video.emit("loadedmetadata");
    video.emit("playing");
    expect(state()).toBe("playing");
    expect(video.element.currentTime).toBe(12);
  });

  test("counts refusals anew once the video opened or no phone sent it", async () => {
    const answers = [206, 503, 206, 206];
    const { video, attached, actor, state } = attach(() => respond(answers.shift() ?? 206));
    attached.play();
    video.fail(4);
    await vi.waitFor(() => expect(loadsOf(video)).toBe(2));
    video.fail(4);
    await vi.waitFor(() => expect(state()).toBe("holderDropped"));
    actor.send(videoPlayerEvents.holdersChanged.create({ connected: true }));
    video.fail(4);
    await vi.waitFor(() => expect(loadsOf(video)).toBe(4));
    video.emit("loadedmetadata");
    video.fail(4);
    await vi.waitFor(() => expect(loadsOf(video)).toBe(5));
    expect(state()).toBe("fetchingVideo");
  });

  test("stays paused when the refusal is explained after a pause", async () => {
    const { video, attached, actor, asked, state } = attach();
    attached.play();
    video.fail(4);
    actor.send(videoPlayerEvents.pausePressed.create());
    await vi.waitFor(() => expect(asked).toHaveLength(1));
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(state()).toBe("paused");
    expect(loadsOf(video)).toBe(1);
  });

  test("waits when the source is refused because no phone sends it", async () => {
    const { video, attached, state } = attach(() => respond(503));
    attached.play();
    video.fail(4);
    await vi.waitFor(() => expect(state()).toBe("holderDropped"));
  });

  test("stops when there is no space for it, tries nothing by itself, and loads again on play", async () => {
    vi.useFakeTimers();
    let status = 507;
    const { video, attached, asked, state } = attach(() => respond(status));
    attached.play();
    video.fail(4);
    await vi.waitFor(() => expect(state()).toBe("noSpace"));
    vi.advanceTimersByTime(120_000);
    expect([state(), loadsOf(video), asked.length]).toEqual(["noSpace", 1, 1]);
    attached.play();
    video.fail(4);
    await vi.waitFor(() => expect(asked).toHaveLength(2));
    await vi.waitFor(() => expect(state()).toBe("noSpace"));
    status = 206;
    attached.play();
    video.emit("loadedmetadata");
    video.emit("playing");
    expect([state(), loadsOf(video)]).toEqual(["playing", 3]);
    vi.useRealTimers();
  });

  test("stops when the space runs out halfway, and goes on at the same place", async () => {
    const { video, attached, state } = attachPlayingAt(12, () => respond(507));
    video.fail(2);
    await vi.waitFor(() => expect(state()).toBe("noSpace"));
    expect(loadsOf(video)).toBe(1);
    attached.play();
    video.emit("loadedmetadata");
    video.emit("playing");
    expect([state(), video.element.currentTime]).toEqual(["playing", 12]);
  });

  test("is silent when no data comes, without an error, because there is no space", async () => {
    vi.useFakeTimers();
    const { video, attached, state } = attach(() => respond(507));
    attached.play();
    vi.advanceTimersByTime(20_000);
    await vi.waitFor(() => expect(state()).toBe("noSpace"));
    expect(video.element.paused).toBe(true);
    vi.useRealTimers();
  });

  test("tries again when the device's own button plays it without space", async () => {
    const { video, state } = attachPlayingAt(12, () => respond(507));
    video.fail(2);
    await vi.waitFor(() => expect(state()).toBe("noSpace"));
    playByDevice(video);
    expect([state(), loadsOf(video), video.element.paused]).toEqual(["fetchingVideo", 2, false]);
    video.emit("loadedmetadata");
    video.emit("playing");
    expect([state(), video.element.currentTime]).toEqual(["playing", 12]);
  });

  test("stays silent when the device's own button plays it without space and nobody has it", async () => {
    const { video, actor, state } = attachPlayingAt(12, () => respond(507));
    video.fail(2);
    await vi.waitFor(() => expect(state()).toBe("noSpace"));
    actor.send(videoPlayerEvents.holdersChanged.create({ connected: false }));
    playByDevice(video);
    expect([state(), video.element.paused]).toEqual(["nobodyHasIt", true]);
    expect(video.element.hasAttribute("src")).toBe(false);
  });

  test("goes on playing when the answer about the space comes after it plays again", async () => {
    vi.useFakeTimers();
    const later = answerLater();
    const { video, state } = attachPlayingAt(12, later.fetchPart);
    video.emit("waiting");
    vi.advanceTimersByTime(20_000);
    expect(state()).toBe("holderDropped");
    video.emit("progress");
    video.emit("playing");
    vi.useRealTimers();
    await later.sendNoSpace();
    expect([state(), video.element.paused]).toEqual(["playing", false]);
  });

  test("ignores an answer about the space for an earlier load", async () => {
    const later = answerLater();
    const answers = [later.fetchPart, () => respond(503)];
    const { video, asked, attached, state } = attachPlayingAt(12, () => {
      const answer = answers.shift();
      return answer ? answer() : Promise.reject(new TypeError("asked too often"));
    });
    video.fail(2);
    attached.play();
    video.fail(2);
    expect([loadsOf(video), asked.length]).toEqual([2, 2]);
    await later.sendNoSpace();
    expect(state()).toBe("holderDropped");
  });

  test("ignores an answer about the space that comes after the viewer closed", async () => {
    const later = answerLater();
    const { video, attached, state } = attachPlayingAt(12, later.fetchPart);
    video.fail(2);
    attached.detach();
    await later.sendNoSpace();
    expect(state()).toBe("holderDropped");
  });

  test("leaves full screen when there is no space for it", async () => {
    const { video, state } = attachPlayingAt(12, () => respond(507));
    const exits = countFullScreenExits(video);
    video.fail(2);
    await vi.waitFor(() => expect(state()).toBe("noSpace"));
    expect(exits()).toBe(1);
  });

  test("waits when even one byte cannot be asked for", async () => {
    const { video, attached, state } = attach(() => Promise.reject(new TypeError("offline")));
    attached.play();
    video.fail(4);
    await vi.waitFor(() => expect(state()).toBe("holderDropped"));
  });

  test("ignores an answer that comes after the viewer closed", async () => {
    let sendAnswer = (_answer: Response): void => {};
    const answer = new Promise<Response>((resolve) => {
      sendAnswer = resolve;
    });
    const { video, attached, state } = attach(() => answer);
    attached.play();
    video.fail(4);
    attached.detach();
    sendAnswer(new Response(undefined, { status: 206 }));
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(state()).toBe("fetchingVideo");
  });
});

describe("closing the viewer", () => {
  test("stops the video and drops its source, once", () => {
    const { video, attached } = attachPlayingAt(5);
    attached.detach();
    attached.detach();
    expect(video.calls.slice(2)).toEqual(["pause", "load"]);
    expect(video.element.hasAttribute("src")).toBe(false);
  });

  test("tells the player nothing more", () => {
    const { video, attached, state } = attachPlayingAt(5);
    attached.detach();
    video.emit("ended");
    expect(state()).toBe("playing");
  });

  test("a refusal that comes after it is closed does nothing", async () => {
    const video = fakeVideo(document);
    // The first answer would play again; the second would send the press back to paused.
    const answers: StartRefusal[] = ["tryAgain", "pause"];
    let refusals = 0;
    const actor = videoPlayerMachine.create({ holderConnected: true });
    const attached = attachVideo({
      video: video.element,
      actor,
      url: URL_OF_VIDEO,
      fetchPart: () => respond(206),
      onStartRefused: () => {
        refusals += 1;
        return answers.shift() ?? "pause";
      },
    });
    opened.push(attached);
    video.refusePlayWith("NotAllowedError");
    attached.play();
    attached.detach();
    await Promise.resolve();
    expect({
      refused: refusals,
      plays: video.calls.filter((call) => call === "play").length,
      state: actor.snapshot().path[0],
    }).toEqual({ refused: 0, plays: 1, state: "fetchingVideo" });
  });
});

describe("the sound choice reports only the person's changes", () => {
  test("a set to the current mute leaves the person's next change saved", () => {
    const video = fakeVideo(document);
    const chosen: boolean[] = [];
    const actor = videoPlayerMachine.create({ holderConnected: true });
    const attached = attachVideo({
      video: video.element,
      actor,
      url: URL_OF_VIDEO,
      fetchPart: () => respond(206),
      onSoundChosen: (isOff) => chosen.push(isOff),
    });
    opened.push(attached);
    Object.defineProperty(video.element, "readyState", { value: 4 });
    expect(video.element.muted).toBe(false);
    attached.setMuted(false);
    video.element.muted = true;
    video.emit("volumechange");
    expect(chosen).toEqual([true]);
  });
});
