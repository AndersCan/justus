import { describe, expect, test } from "vite-plus/test";
import { videoPlayerEvents as ev, videoPlayerMachine } from "./player-machine";

interface PlayerFacts {
  held?: boolean;
  holderConnected?: boolean;
  codecKnown?: boolean;
  canDecode?: boolean;
}

function make(facts: PlayerFacts = {}) {
  return videoPlayerMachine.create({
    held: facts.held ?? false,
    holderConnected: facts.holderConnected ?? false,
    codecKnown: facts.codecKnown ?? true,
    canDecode: facts.canDecode ?? true,
  });
}

function stateOf(player: ReturnType<typeof make>) {
  return player.snapshot().path[0];
}

function positionOf(player: ReturnType<typeof make>) {
  return player.snapshot().context.position;
}

/** A player that is playing, given these facts. */
function playingFrom(facts: PlayerFacts) {
  const player = make(facts);
  player.send(ev.playPressed.create());
  player.send(ev.started.create());
  return player;
}

describe("video player machine", () => {
  test("starts in the poster and never plays by itself", () => {
    const player = make({ held: true, holderConnected: true });
    expect(stateOf(player)).toBe("poster");
  });

  test("starts in cannotPlay with updateApp when the codec is not known", () => {
    const player = make({ codecKnown: false });
    expect({ state: stateOf(player), reason: player.snapshot().context.reason }).toEqual({
      state: "cannotPlay",
      reason: "updateApp",
    });
  });

  test("starts in cannotPlay with cannotDecode when this phone cannot decode the video", () => {
    const player = make({ held: true, canDecode: false });
    expect({ state: stateOf(player), reason: player.snapshot().context.reason }).toEqual({
      state: "cannotPlay",
      reason: "cannotDecode",
    });
  });

  test("asks for an app update when the codec is not known, also on a phone that cannot decode", () => {
    const player = make({ codecKnown: false, canDecode: false });
    expect(player.snapshot().context.reason).toBe("updateApp");
  });

  test("play does nothing on a phone that cannot decode the video", () => {
    const player = make({ held: true, canDecode: false });
    player.send(ev.playPressed.create());
    expect(stateOf(player)).toBe("cannotPlay");
  });

  test("play from the poster loads when this phone holds the video", () => {
    const player = make({ held: true });
    player.send(ev.playPressed.create());
    expect(stateOf(player)).toBe("fetchingVideo");
  });

  test("play from the poster with only a connected holder loads too", () => {
    const player = make({ holderConnected: true });
    player.send(ev.playPressed.create());
    expect(stateOf(player)).toBe("fetchingVideo");
  });

  test("play from the poster with nobody holding it goes to nobodyHasIt", () => {
    const player = make();
    player.send(ev.playPressed.create());
    expect(stateOf(player)).toBe("nobodyHasIt");
  });

  test("play from paused loads at the kept position when a holder exists", () => {
    const player = make({ holderConnected: true });
    player.send(ev.playPressed.create());
    player.send(ev.started.create());
    player.send(ev.positionChanged.create({ seconds: 42 }));
    player.send(ev.pausePressed.create());
    player.send(ev.playPressed.create());
    expect({ state: stateOf(player), position: player.snapshot().context.position }).toEqual({
      state: "fetchingVideo",
      position: 42,
    });
  });

  test("play from paused goes to holderDropped when nobody holds it", () => {
    const player = make({ holderConnected: true });
    player.send(ev.playPressed.create());
    player.send(ev.started.create());
    player.send(ev.pausePressed.create());
    player.send(ev.holdersChanged.create({ connected: false }));
    player.send(ev.playPressed.create());
    expect(stateOf(player)).toBe("holderDropped");
  });

  test("started moves fetchingVideo to playing", () => {
    const player = make({ held: true });
    player.send(ev.playPressed.create());
    player.send(ev.started.create());
    expect(stateOf(player)).toBe("playing");
  });

  test("pause moves playing, fetchingVideo and holderDropped to paused", () => {
    const fromPlaying = make({ held: true });
    fromPlaying.send(ev.playPressed.create());
    fromPlaying.send(ev.started.create());
    fromPlaying.send(ev.pausePressed.create());
    expect(stateOf(fromPlaying)).toBe("paused");

    const fromLoading = make({ held: true });
    fromLoading.send(ev.playPressed.create());
    fromLoading.send(ev.pausePressed.create());
    expect(stateOf(fromLoading)).toBe("paused");

    const fromWaiting = make({ holderConnected: true });
    fromWaiting.send(ev.playPressed.create());
    fromWaiting.send(ev.holdersChanged.create({ connected: false }));
    fromWaiting.send(ev.pausePressed.create());
    expect(stateOf(fromWaiting)).toBe("paused");
  });

  test("a start refused by the browser goes back to the poster from the start, and to paused after a position", () => {
    const fromStart = make({ holderConnected: true });
    fromStart.send(ev.playPressed.create());
    fromStart.send(ev.startRefused.create());
    const fromPosition = make({ holderConnected: true });
    fromPosition.send(ev.playPressed.create());
    fromPosition.send(ev.positionChanged.create({ seconds: 5 }));
    fromPosition.send(ev.startRefused.create());
    expect({
      fromStart: { state: stateOf(fromStart), isSlow: fromStart.snapshot().context.isSlow },
      fromPosition: stateOf(fromPosition),
    }).toEqual({ fromStart: { state: "poster", isSlow: false }, fromPosition: "paused" });
  });

  test("a press that is needed to go on shows the poster and keeps the position", () => {
    const from = {
      fetchingVideo: [],
      playing: [ev.started.create()],
      paused: [ev.pausePressed.create()],
      holderDropped: [ev.fetchFailed.create()],
    };
    const seen = Object.entries(from).map(([state, events]) => {
      const player = make({ holderConnected: true });
      player.send(ev.playPressed.create());
      player.send(ev.positionChanged.create({ seconds: 12 }));
      for (const each of events) player.send(each);
      const before = stateOf(player);
      player.send(ev.pressNeeded.create());
      const { position, isSlow } = player.snapshot().context;
      return { isReached: before === state, state: stateOf(player), position, isSlow };
    });
    const poster = { isReached: true, state: "poster", position: 12, isSlow: false };
    expect(seen).toEqual([poster, poster, poster, poster]);
  });

  test("a start refused by the browser is ignored while playing", () => {
    const player = playingFrom({ held: true });
    player.send(ev.startRefused.create());
    expect(stateOf(player)).toBe("playing");
  });

  test("a position moved before play is ignored, and one moved while playing is kept", () => {
    const player = make({ held: true });
    const seen: number[] = [];
    player.send(ev.positionChanged.create({ seconds: 5 }));
    seen.push(player.snapshot().context.position);
    player.send(ev.playPressed.create());
    player.send(ev.started.create());
    player.send(ev.positionChanged.create({ seconds: 5 }));
    seen.push(player.snapshot().context.position);
    expect(seen).toEqual([0, 5]);
  });

  test("ended goes to the poster at position 0", () => {
    const player = make({ held: true });
    player.send(ev.playPressed.create());
    player.send(ev.started.create());
    player.send(ev.positionChanged.create({ seconds: 99 }));
    player.send(ev.ended.create());
    expect(stateOf(player)).toBe("poster");
    expect(player.snapshot().context.position).toBe(0);
  });

  test("the holder-connected flag follows a holder connecting and then leaving, from the poster", () => {
    const player = make();
    const flags: boolean[] = [];
    player.send(ev.holdersChanged.create({ connected: true }));
    flags.push(player.snapshot().context.holderConnected);
    player.send(ev.holdersChanged.create({ connected: false }));
    flags.push(player.snapshot().context.holderConnected);
    expect(flags).toEqual([true, false]);
  });

  test("losing the only holder while fetchingVideo goes to holderDropped", () => {
    const player = make({ holderConnected: true });
    player.send(ev.playPressed.create());
    player.send(ev.holdersChanged.create({ connected: false }));
    expect(stateOf(player)).toBe("holderDropped");
  });

  test("losing the only holder while playing plays on until the fetched part ends", () => {
    const player = playingFrom({ holderConnected: true });
    player.send(ev.holdersChanged.create({ connected: false }));
    const afterDrop = stateOf(player);
    player.send(ev.positionChanged.create({ seconds: 20 }));
    player.send(ev.stalled.create());
    expect({ afterDrop, state: stateOf(player), position: positionOf(player) }).toEqual({
      afterDrop: "playing",
      state: "holderDropped",
      position: 20,
    });
  });

  test("a stall with a holder connected fetches, then plays on", () => {
    const player = playingFrom({ holderConnected: true });
    player.send(ev.stalled.create());
    const stalledState = stateOf(player);
    player.send(ev.started.create());
    expect([stalledState, stateOf(player)]).toEqual(["fetchingVideo", "playing"]);
  });

  test("the holder dropping during a jump keeps the position jumped to", () => {
    const player = playingFrom({ holderConnected: true });
    player.send(ev.stalled.create());
    player.send(ev.positionChanged.create({ seconds: 300 }));
    player.send(ev.holdersChanged.create({ connected: false }));
    player.send(ev.holdersChanged.create({ connected: true }));
    expect({ state: stateOf(player), position: positionOf(player) }).toEqual({
      state: "fetchingVideo",
      position: 300,
    });
  });

  test("a jump while paused or waiting is kept, and waiting plays a fetched part", () => {
    const player = playingFrom({ holderConnected: true });
    player.send(ev.pausePressed.create());
    player.send(ev.positionChanged.create({ seconds: 60 }));
    const paused = positionOf(player);
    player.send(ev.holdersChanged.create({ connected: false }));
    player.send(ev.playPressed.create());
    player.send(ev.positionChanged.create({ seconds: 10 }));
    player.send(ev.started.create());
    expect({ paused, state: stateOf(player), position: positionOf(player) }).toEqual({
      paused: 60,
      state: "playing",
      position: 10,
    });
  });

  test("a failed fetch waits although a holder seems connected, and play tries again", () => {
    const player = make({ holderConnected: true });
    player.send(ev.playPressed.create());
    player.send(ev.fetchFailed.create());
    const failed = stateOf(player);
    player.send(ev.playPressed.create());
    expect([failed, stateOf(player)]).toEqual(["holderDropped", "fetchingVideo"]);
  });

  test("a failed fetch counts as slow through every new try, until the video plays", () => {
    const actor = videoPlayerMachine.create({ holderConnected: true });
    function isSlow() {
      return actor.snapshot().context.isSlow;
    }
    actor.send(ev.playPressed.create());
    actor.send(ev.fetchFailed.create());
    const seen = [isSlow()];
    actor.send(ev.retryDue.create());
    seen.push(isSlow());
    actor.send(ev.started.create());
    seen.push(isSlow());
    expect(seen).toEqual([true, true, false]);
  });

  test("a phone that comes back starts afresh, and so does play after a pause", () => {
    const actor = videoPlayerMachine.create({ holderConnected: true });
    function isSlow() {
      return actor.snapshot().context.isSlow;
    }
    actor.send(ev.playPressed.create());
    actor.send(ev.fetchFailed.create());
    actor.send(ev.holdersChanged.create({ connected: false }));
    actor.send(ev.holdersChanged.create({ connected: true }));
    expect(isSlow()).toBe(false);
    actor.send(ev.fetchFailed.create());
    actor.send(ev.pausePressed.create());
    actor.send(ev.playPressed.create());
    expect(isSlow()).toBe(false);
  });

  test("a due retry fetches again only while a holder seems connected, and never starts a paused video", () => {
    const outcomes = [true, false].map((holderConnected) => {
      const player = make({ holderConnected: true });
      player.send(ev.playPressed.create());
      player.send(ev.fetchFailed.create());
      player.send(ev.holdersChanged.create({ connected: holderConnected }));
      if (holderConnected) player.send(ev.fetchFailed.create());
      player.send(ev.retryDue.create());
      return stateOf(player);
    });
    const paused = make({ holderConnected: true });
    paused.send(ev.playPressed.create());
    paused.send(ev.pausePressed.create());
    paused.send(ev.retryDue.create());
    expect([...outcomes, stateOf(paused)]).toEqual(["fetchingVideo", "holderDropped", "paused"]);
  });

  test("play in holderDropped without a holder keeps waiting", () => {
    const player = make({ holderConnected: true });
    player.send(ev.playPressed.create());
    player.send(ev.holdersChanged.create({ connected: false }));
    player.send(ev.playPressed.create());
    expect(stateOf(player)).toBe("holderDropped");
  });

  test("a pause reported just before the end still ends at the poster", () => {
    const player = playingFrom({ held: true });
    player.send(ev.positionChanged.create({ seconds: 99 }));
    player.send(ev.pausePressed.create());
    player.send(ev.ended.create());
    expect({ state: stateOf(player), position: positionOf(player) }).toEqual({
      state: "poster",
      position: 0,
    });
  });

  test("a holder connecting in holderDropped resumes fetchingVideo at the same position", () => {
    const player = make({ holderConnected: true });
    player.send(ev.playPressed.create());
    player.send(ev.started.create());
    player.send(ev.positionChanged.create({ seconds: 12 }));
    player.send(ev.holdersChanged.create({ connected: false }));
    player.send(ev.stalled.create());
    player.send(ev.holdersChanged.create({ connected: true }));
    expect({ state: stateOf(player), position: player.snapshot().context.position }).toEqual({
      state: "fetchingVideo",
      position: 12,
    });
  });

  test("a holder connecting in nobodyHasIt goes to the poster and does not start", () => {
    const player = make();
    player.send(ev.playPressed.create());
    player.send(ev.holdersChanged.create({ connected: true }));
    expect(stateOf(player)).toBe("poster");
  });

  test("once the whole video has arrived, losing the other holder keeps it playing", () => {
    const player = make({ holderConnected: true });
    player.send(ev.playPressed.create());
    player.send(ev.started.create());
    player.send(ev.wholeVideoArrived.create());
    expect(player.snapshot().context.held).toBe(true);
    player.send(ev.holdersChanged.create({ connected: false }));
    expect(stateOf(player)).toBe("playing");
  });

  test("the whole video arriving while holderDropped starts fetchingVideo", () => {
    const player = make({ holderConnected: true });
    player.send(ev.playPressed.create());
    player.send(ev.holdersChanged.create({ connected: false }));
    player.send(ev.wholeVideoArrived.create());
    expect(stateOf(player)).toBe("fetchingVideo");
  });

  test.each([
    ["fetchingVideo", []],
    ["playing", [ev.started.create()]],
    ["holderDropped", [ev.fetchFailed.create()]],
  ])("no space found in %s stops the tries until play is pressed again", (from, events) => {
    const player = make({ holderConnected: true });
    player.send(ev.playPressed.create());
    player.send(ev.positionChanged.create({ seconds: 7 }));
    for (const event of events) {
      player.send(event);
    }
    expect(stateOf(player)).toBe(from);
    player.send(ev.noSpaceFound.create());
    player.send(ev.retryDue.create());
    player.send(ev.holdersChanged.create({ connected: true }));
    expect(stateOf(player)).toBe("noSpace");
    player.send(ev.playPressed.create());
    const { isSlow, position } = player.snapshot().context;
    expect([stateOf(player), isSlow, position]).toEqual(["fetchingVideo", false, 7]);
  });

  test("play without space and without a phone that has the video says that nobody has it", () => {
    const player = make({ holderConnected: true });
    player.send(ev.playPressed.create());
    player.send(ev.noSpaceFound.create());
    player.send(ev.holdersChanged.create({ connected: false }));
    expect(stateOf(player)).toBe("noSpace");
    player.send(ev.playPressed.create());
    expect(stateOf(player)).toBe("nobodyHasIt");
  });

  test("a video that is on this phone after all goes from noSpace to the poster", () => {
    const player = make({ holderConnected: true });
    player.send(ev.playPressed.create());
    player.send(ev.noSpaceFound.create());
    player.send(ev.wholeVideoArrived.create());
    expect(stateOf(player)).toBe("poster");
  });

  test("a decode failure while fetchingVideo or playing goes to cannotPlay with cannotDecode", () => {
    const fetchingVideo = make({ held: true });
    fetchingVideo.send(ev.playPressed.create());
    fetchingVideo.send(ev.decodeFailed.create());
    expect({
      state: stateOf(fetchingVideo),
      reason: fetchingVideo.snapshot().context.reason,
    }).toEqual({
      state: "cannotPlay",
      reason: "cannotDecode",
    });

    const playing = make({ held: true });
    playing.send(ev.playPressed.create());
    playing.send(ev.started.create());
    playing.send(ev.decodeFailed.create());
    expect({ state: stateOf(playing), reason: playing.snapshot().context.reason }).toEqual({
      state: "cannotPlay",
      reason: "cannotDecode",
    });
  });
});
