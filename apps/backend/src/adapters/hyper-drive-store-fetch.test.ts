import { expect, test } from "vite-plus/test";
import { fetchStoppable } from "./hyper-drive-store-fetch.ts";
import { createPathUses } from "./hyper-drive-store-uses.ts";

test("a download that gave up opens no session of the drive's files afterwards", async () => {
  let opened = 0;
  const core = {
    writable: false,
    on() {},
    session() {
      opened++;
      return { ready: () => Promise.resolve(), close: () => Promise.resolve() };
    },
  };
  const blob = { blockOffset: 0, blockLength: 1, byteOffset: 0, byteLength: 9 };
  let answerLate = () => {};
  const drive = {
    writable: false,
    entry: () => Promise.resolve({ value: { blob } }),
    getBlobs: () =>
      new Promise((resolve) => {
        answerLate = () => resolve({ core });
      }),
  };

  const result = await fetchStoppable(drive, {
    path: "/a",
    timeoutMs: 20,
    entryMs: 20,
    download: createPathUses().download("/a"),
    onBlock: () => {},
  });
  expect(result).toBe("timedOut");
  answerLate();
  await new Promise((resolve) => setTimeout(resolve, 5));
  expect(opened).toBe(0);
});
