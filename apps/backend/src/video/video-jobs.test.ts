import { expect, test } from "vite-plus/test";
import { createVideoJobs, type LandedVideo } from "./video-jobs.ts";

function jobsWithAlbum() {
  const removed: LandedVideo[] = [];
  const jobs = createVideoJobs({
    remove(video) {
      removed.push(video);
      return Promise.resolve(true);
    },
  });
  return { jobs, removed };
}

const VIDEO = { id: "v1", folderId: "album" };

test("a cancel while the add runs stops it and removes nothing", async () => {
  const { jobs, removed } = jobsWithAlbum();
  const add = jobs.run({ jobId: "job" }, async (cancelSwitch) => {
    await cancelSwitch.whenCancelled;
    throw new Error("cancelled");
  });
  expect(await jobs.cancel("job")).toBe(true);
  expect((await add)[0]).toBeTruthy();
  expect(removed).toEqual([]);
});

test("a cancel after the video landed removes it, once", async () => {
  const { jobs, removed } = jobsWithAlbum();
  await jobs.run({ jobId: "job" }, (cancelSwitch) => {
    cancelSwitch.settle();
    return Promise.resolve([null, VIDEO]);
  });
  expect(await jobs.cancel("job")).toBe(true);
  expect(removed).toEqual([VIDEO]);
  expect(await jobs.cancel("job")).toBe(false);
});

test("a cancel between landing and the answer waits for the video and removes it", async () => {
  const { jobs, removed } = jobsWithAlbum();
  let answer = () => {};
  const add = jobs.run({ jobId: "job" }, async (cancelSwitch) => {
    cancelSwitch.settle();
    await new Promise<void>((resolve) => {
      answer = resolve;
    });
    return [null, VIDEO];
  });
  const cancelled = jobs.cancel("job");
  answer();
  await add;
  expect(await cancelled).toBe(true);
  expect(removed).toEqual([VIDEO]);
});

test("a cancel of a job nobody started answers false", async () => {
  const { jobs } = jobsWithAlbum();
  expect(await jobs.cancel("other")).toBe(false);
});

test("an add still running can be stopped however many landed since it began", async () => {
  const { jobs } = jobsWithAlbum();
  const slow = jobs.run({ jobId: "slow" }, async (cancelSwitch) => {
    await cancelSwitch.whenCancelled;
    throw new Error("cancelled");
  });
  for (let count = 0; count < 40; count++) {
    await jobs.run({ jobId: `job-${count}` }, () => Promise.resolve([null, VIDEO]));
  }
  expect(await jobs.cancel("slow")).toBe(true);
  expect((await slow)[1]).toBe(null);
});
