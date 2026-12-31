import { VirtualClock } from "@mantaq/core";
import { recordRuns } from "@mantaq/inspect/record";
import { expect, test } from "vite-plus/test";
import {
  albumSpeedSeen,
  fileSeen,
  savingFileMachine,
  savingSpeed,
  SILENCE_MS,
} from "./saving-file-machine";

const make = recordRuns(savingFileMachine);
const beach = {
  folderId: "summer",
  photoId: "beach",
  bytesHere: 45,
  bytes: 100,
  next: [],
};

test("Home Mac saves a video, and the bytes stop", async () => {
  const clock = VirtualClock();
  const actor = make.create({ clock });
  actor.send(fileSeen.create({ progress: beach }));
  const speed = { folderId: "summer", bytesPerSecond: 9_100_000, isDone: false };
  actor.send(albumSpeedSeen.create({ speed }));
  clock.advance(SILENCE_MS - 1);
  const { context } = actor.snapshot();
  expect([actor.state.name, context.file?.photoId, savingSpeed(context)]).toEqual([
    "fileComing",
    "beach",
    9_100_000,
  ]);
  clock.advance(1);
  await actor.settled();
  expect([actor.state.name, actor.snapshot().context]).toEqual(["nothingComing", { speeds: {} }]);
});
