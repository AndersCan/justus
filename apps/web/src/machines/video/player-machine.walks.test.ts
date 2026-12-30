import { recordRuns } from "@mantaq/inspect/record";
import { expect, test } from "vite-plus/test";
import { videoPlayerMachine } from "./player-machine";

const make = recordRuns(videoPlayerMachine);

test("A video plays to the end", async () => {
  const actor = make.create();
  actor.send({ type: "PLAY_PRESSED" });
  actor.send({ type: "HOLDERS_CHANGED", payload: { connected: true } });
  actor.send({ type: "PLAY_PRESSED" });
  actor.send({ type: "PLAYBACK_BEGAN" });
  actor.send({ type: "POSITION_CHANGED", payload: { seconds: 30 } });
  actor.send({ type: "ENDED" });
  await actor.settled();
  expect({ state: actor.state.name, context: actor.snapshot().context }).toEqual({
    state: "poster",
    context: {
      position: 0,
      held: false,
      holderConnected: true,
      isSlow: false,
      reason: undefined,
      isSoundOff: false,
    },
  });
});

test("The phone with the video drops off, then comes back at the same place", async () => {
  const actor = make.create();
  actor.send({ type: "HOLDERS_CHANGED", payload: { connected: true } });
  actor.send({ type: "PLAY_PRESSED" });
  actor.send({ type: "PLAYBACK_BEGAN" });
  actor.send({ type: "POSITION_CHANGED", payload: { seconds: 42 } });
  actor.send({ type: "HOLDERS_CHANGED", payload: { connected: false } });
  actor.send({ type: "STALLED" });
  actor.send({ type: "HOLDERS_CHANGED", payload: { connected: true } });
  actor.send({ type: "PLAYBACK_BEGAN" });
  await actor.settled();
  expect({ state: actor.state.name, context: actor.snapshot().context }).toEqual({
    state: "playing",
    context: {
      position: 42,
      held: false,
      holderConnected: true,
      isSlow: false,
      reason: undefined,
      isSoundOff: false,
    },
  });
});

test("Nobody connected has the video, then someone connects", async () => {
  const actor = make.create();
  actor.send({ type: "PLAY_PRESSED" });
  actor.send({ type: "HOLDERS_CHANGED", payload: { connected: true } });
  actor.send({ type: "PLAY_PRESSED" });
  await actor.settled();
  expect({ state: actor.state.name, context: actor.snapshot().context }).toEqual({
    state: "fetchingVideo",
    context: {
      position: 0,
      held: false,
      holderConnected: true,
      isSlow: false,
      reason: undefined,
      isSoundOff: false,
    },
  });
});

test("The app goes to the background while a video plays", async () => {
  const actor = make.create();
  actor.send({ type: "HOLDERS_CHANGED", payload: { connected: true } });
  actor.send({ type: "PLAY_PRESSED" });
  actor.send({ type: "PLAYBACK_BEGAN" });
  actor.send({ type: "PAUSE_PRESSED" });
  actor.send({ type: "PLAY_PRESSED" });
  await actor.settled();
  expect({ state: actor.state.name, context: actor.snapshot().context }).toEqual({
    state: "fetchingVideo",
    context: {
      position: 0,
      held: false,
      holderConnected: true,
      isSlow: false,
      reason: undefined,
      isSoundOff: false,
    },
  });
});

test("The whole video has arrived, so it plays on when the other phone leaves", async () => {
  const actor = make.create();
  actor.send({ type: "HOLDERS_CHANGED", payload: { connected: true } });
  actor.send({ type: "PLAY_PRESSED" });
  actor.send({ type: "PLAYBACK_BEGAN" });
  actor.send({ type: "WHOLE_VIDEO_ARRIVED" });
  actor.send({ type: "HOLDERS_CHANGED", payload: { connected: false } });
  await actor.settled();
  expect({ state: actor.state.name, context: actor.snapshot().context }).toEqual({
    state: "playing",
    context: {
      position: 0,
      held: true,
      holderConnected: false,
      isSlow: false,
      reason: undefined,
      isSoundOff: false,
    },
  });
});

test("This phone cannot play the video", async () => {
  const actor = make.create();
  actor.send({ type: "HOLDERS_CHANGED", payload: { connected: true } });
  actor.send({ type: "PLAY_PRESSED" });
  actor.send({ type: "DECODE_FAILED" });
  await actor.settled();
  expect({ state: actor.state.name, context: actor.snapshot().context }).toEqual({
    state: "cannotPlay",
    context: {
      position: 0,
      held: false,
      holderConnected: true,
      isSlow: false,
      reason: "cannotDecode",
      isSoundOff: false,
    },
  });
});

test("The phone with the video drops off while jumping ahead", async () => {
  const actor = make.create();
  actor.send({ type: "HOLDERS_CHANGED", payload: { connected: true } });
  actor.send({ type: "PLAY_PRESSED" });
  actor.send({ type: "PLAYBACK_BEGAN" });
  actor.send({ type: "STALLED" });
  actor.send({ type: "POSITION_CHANGED", payload: { seconds: 300 } });
  actor.send({ type: "HOLDERS_CHANGED", payload: { connected: false } });
  actor.send({ type: "HOLDERS_CHANGED", payload: { connected: true } });
  actor.send({ type: "PLAYBACK_BEGAN" });
  await actor.settled();
  expect({ state: actor.state.name, position: actor.snapshot().context.position }).toEqual({
    state: "playing",
    position: 300,
  });
});

test("A part could not be fetched, and play is pressed again", async () => {
  const actor = make.create();
  actor.send({ type: "HOLDERS_CHANGED", payload: { connected: true } });
  actor.send({ type: "PLAY_PRESSED" });
  actor.send({ type: "FETCH_FAILED" });
  actor.send({ type: "PLAY_PRESSED" });
  actor.send({ type: "PLAYBACK_BEGAN" });
  await actor.settled();
  expect(actor.state.name).toBe("playing");
});

test("The link drops without an error, and the video goes on by itself", async () => {
  const actor = make.create();
  actor.send({ type: "HOLDERS_CHANGED", payload: { connected: true } });
  actor.send({ type: "PLAY_PRESSED" });
  actor.send({ type: "FETCH_FAILED" });
  actor.send({ type: "RETRY_DUE" });
  actor.send({ type: "FETCH_FAILED" });
  actor.send({ type: "RETRY_DUE" });
  await actor.settled();
  expect({ state: actor.state.name, isSlow: actor.snapshot().context.isSlow }).toEqual({
    state: "fetchingVideo",
    isSlow: true,
  });
  actor.send({ type: "PLAYBACK_BEGAN" });
  await actor.settled();
  expect({ state: actor.state.name, isSlow: actor.snapshot().context.isSlow }).toEqual({
    state: "playing",
    isSlow: false,
  });
});

test("A jump never lands, and the video goes on at the place it went to", async () => {
  const actor = make.create();
  actor.send({ type: "HOLDERS_CHANGED", payload: { connected: true } });
  actor.send({ type: "PLAY_PRESSED" });
  actor.send({ type: "PLAYBACK_BEGAN" });
  actor.send({ type: "POSITION_CHANGED", payload: { seconds: 5 } });
  actor.send({ type: "POSITION_CHANGED", payload: { seconds: 175 } });
  actor.send({ type: "STALLED" });
  actor.send({ type: "FETCH_FAILED" });
  actor.send({ type: "RETRY_DUE" });
  actor.send({ type: "PLAYBACK_BEGAN" });
  await actor.settled();
  expect({ state: actor.state.name, position: actor.snapshot().context.position }).toEqual({
    state: "playing",
    position: 175,
  });
});

test("The phone is nearly full, and play is pressed again once there is room", async () => {
  const actor = make.create();
  actor.send({ type: "HOLDERS_CHANGED", payload: { connected: true } });
  actor.send({ type: "PLAY_PRESSED" });
  actor.send({ type: "NO_SPACE_FOUND" });
  await actor.settled();
  const stopped = actor.state.name;
  actor.send({ type: "PLAY_PRESSED" });
  actor.send({ type: "PLAYBACK_BEGAN" });
  await actor.settled();
  expect([stopped, actor.state.name]).toEqual(["noSpace", "playing"]);
});

test("The browser refuses to start the video by itself, so the person presses play", async () => {
  const actor = make.create();
  actor.send({ type: "HOLDERS_CHANGED", payload: { connected: true } });
  actor.send({ type: "PLAY_PRESSED" });
  actor.send({ type: "START_REFUSED" });
  actor.send({ type: "PLAY_PRESSED" });
  actor.send({ type: "PLAYBACK_BEGAN" });
  await actor.settled();
  expect({ state: actor.state.name, context: actor.snapshot().context }).toEqual({
    state: "playing",
    context: {
      position: 0,
      held: false,
      holderConnected: true,
      isSlow: false,
      reason: undefined,
      isSoundOff: false,
    },
  });
});

test("The phone goes to mobile data, and the video goes on once play is pressed", async () => {
  const actor = make.create();
  actor.send({ type: "HOLDERS_CHANGED", payload: { connected: true } });
  actor.send({ type: "PLAY_PRESSED" });
  actor.send({ type: "PLAYBACK_BEGAN" });
  actor.send({ type: "POSITION_CHANGED", payload: { seconds: 12 } });
  actor.send({ type: "PRESS_NEEDED" });
  const stopped = actor.state.name;
  actor.send({ type: "PLAY_PRESSED" });
  actor.send({ type: "PLAYBACK_BEGAN" });
  await actor.settled();
  const { position } = actor.snapshot().context;
  expect({ stopped, state: actor.state.name, position }).toEqual({
    stopped: "poster",
    state: "playing",
    position: 12,
  });
});
