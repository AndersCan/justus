import { expect, test } from "vite-plus/test";
import type { VideoRow, VideoRowState } from "../add-video/video-rows";
import type { AddBatch } from "../machines/photo-add-machine";
import { joinProgress } from "./join-progress";

function video(id: string, state: VideoRowState): VideoRow {
  return { id, name: id, folderId: "f", state, percent: 0, quality: "default" } as VideoRow;
}

function photos(batch: Partial<AddBatch>): AddBatch {
  return {
    total: 3,
    done: 3,
    added: 3,
    duplicates: 0,
    failed: [],
    waiting: [],
    addedIds: [],
    stopped: false,
    running: false,
    vias: ["library"],
    ...batch,
  };
}

const failure = { source: { kind: "path" as const, path: "/a.jpg" }, message: "boom" };

test.each([
  ["photos first", photos({ running: true, done: 1 }), ["waiting", "waiting"], [2, 5]],
  ["then the videos", photos({}), ["shrinking", "waiting"], [4, 5]],
  ["a failed one counts as handled", photos({ failed: [failure] }), ["notAdded", "saving"], [5, 5]],
  ["videos alone", undefined, ["added", "checking"], [2, 2]],
  ["photos alone", photos({ running: true, done: 0 }), [], [1, 3]],
] as const)("one count for both kinds: %s", (_name, batch, states, [current, total]) => {
  const videos = states.map((state, index) => video(`v${index}`, state));
  expect(joinProgress({ batch, videos }).count).toEqual({ current, total });
});

test("no count once all have ended", () => {
  expect(joinProgress({ batch: photos({}), videos: [video("a", "added")] }).count).toBeUndefined();
});

test.each([
  ["the last added video", photos({}), ["added", "added", "notAdded"], { videoId: "v1" }],
  ["the photos, while no video was added", photos({}), ["shrinking"], "photos"],
  ["nothing while the photos still go in", photos({ running: true }), ["waiting"], undefined],
  ["not the photos when some failed", photos({ failed: [failure] }), [], undefined],
] as const)("what closes everything that was added: %s", (_name, batch, states, closer) => {
  const videos = states.map((state, index) => video(`v${index}`, state));
  expect(joinProgress({ batch, videos }).closer).toEqual(closer);
});
