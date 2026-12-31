import { VirtualClock } from "@mantaq/core";
import { recordRuns } from "@mantaq/inspect/record";
import { expect, test } from "vite-plus/test";
import {
  downloadProgressMachine,
  PROGRESS_EXPIRY_MS,
  shownProgress,
} from "./download-progress-machine";

const make = recordRuns(downloadProgressMachine);

const beach = {
  folderId: "trip",
  photoId: "beach",
  bytesHere: 118_000_000,
  bytes: 190_000_000,
  next: ["cake"],
};
const cake = { ...beach, photoId: "cake", bytesHere: 0, bytes: 540_000_000, next: [] };

test("a video comes, the next one follows, the bytes stop and the bar goes", async () => {
  const clock = VirtualClock();
  const actor = make.create({ clock });
  const seen: unknown[] = [];
  const note = () => seen.push([actor.state.name, shownProgress(actor.snapshot())?.photoId]);
  actor.send({ type: "PROGRESS_SEEN", payload: { progress: beach } });
  note();
  clock.advance(PROGRESS_EXPIRY_MS - 1);
  actor.send({ type: "PROGRESS_SEEN", payload: { progress: cake } });
  clock.advance(PROGRESS_EXPIRY_MS - 1);
  note();
  clock.advance(1);
  await actor.settled();
  note();
  expect(seen).toEqual([
    ["fileComing", "beach"],
    ["fileComing", "cake"],
    ["nothingComing", undefined],
  ]);
});
