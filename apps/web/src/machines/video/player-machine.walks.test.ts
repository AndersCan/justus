import { recordRuns } from "@mantaq/inspect/record";
import { expect, test } from "vite-plus/test";
import { videoPlayerMachine } from "./player-machine";

const make = recordRuns(videoPlayerMachine);

test("A video plays to the end", async () => {
  const actor = make.create();
  actor.send({ type: "PLAY_PRESSED" });
  actor.send({ type: "HOLDERS_CHANGED", payload: { connected: true } });
  actor.send({ type: "PLAY_PRESSED" });
  actor.send({ type: "playbackBegan" });
  actor.send({ type: "POSITION_CHANGED", payload: { seconds: 30 } });
  actor.send({ type: "ENDED" });
  await actor.settled();
  expect({ state: actor.state.name, context: actor.snapshot().context }).toEqual({
    state: "poster",
    context: { position: 0, held: false, holderConnected: true, reason: undefined },
  });
});

test("The phone with the video drops off, then comes back at the same place", async () => {
  const actor = make.create();
  actor.send({ type: "HOLDERS_CHANGED", payload: { connected: true } });
  actor.send({ type: "PLAY_PRESSED" });
  actor.send({ type: "playbackBegan" });
  actor.send({ type: "POSITION_CHANGED", payload: { seconds: 42 } });
  actor.send({ type: "HOLDERS_CHANGED", payload: { connected: false } });
  actor.send({ type: "HOLDERS_CHANGED", payload: { connected: true } });
  actor.send({ type: "playbackBegan" });
  await actor.settled();
  expect({ state: actor.state.name, context: actor.snapshot().context }).toEqual({
    state: "playing",
    context: { position: 42, held: false, holderConnected: true, reason: undefined },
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
    context: { position: 0, held: false, holderConnected: true, reason: undefined },
  });
});

test("The app goes to the background while a video plays", async () => {
  const actor = make.create();
  actor.send({ type: "HOLDERS_CHANGED", payload: { connected: true } });
  actor.send({ type: "PLAY_PRESSED" });
  actor.send({ type: "playbackBegan" });
  actor.send({ type: "PLAYER_HIDDEN" });
  actor.send({ type: "PLAY_PRESSED" });
  await actor.settled();
  expect({ state: actor.state.name, context: actor.snapshot().context }).toEqual({
    state: "fetchingVideo",
    context: { position: 0, held: false, holderConnected: true, reason: undefined },
  });
});

test("The whole video has arrived, so it plays on when the other phone leaves", async () => {
  const actor = make.create();
  actor.send({ type: "HOLDERS_CHANGED", payload: { connected: true } });
  actor.send({ type: "PLAY_PRESSED" });
  actor.send({ type: "playbackBegan" });
  actor.send({ type: "HOLDERS_CHANGED", payload: { connected: false } });
  actor.send({ type: "WHOLE_VIDEO_ARRIVED" });
  actor.send({ type: "playbackBegan" });
  actor.send({ type: "HOLDERS_CHANGED", payload: { connected: false } });
  await actor.settled();
  expect({ state: actor.state.name, context: actor.snapshot().context }).toEqual({
    state: "playing",
    context: { position: 0, held: true, holderConnected: false, reason: undefined },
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
    context: { position: 0, held: false, holderConnected: true, reason: "cannotDecode" },
  });
});
