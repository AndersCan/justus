import { expect, test } from "vite-plus/test";
import { startVideoWorker } from "./src/video-encoder/start-video-worker.phone.ts";
import { phoneWorkerAlias } from "./phone-build.ts";

test("the phone alias takes the worker starter import and nothing else", () => {
  expect(phoneWorkerAlias.find.test("./start-video-worker")).toBe(true);
  expect(phoneWorkerAlias.find.test("./video-worker")).toBe(false);
  expect(phoneWorkerAlias.find.test("./create-video-encoder")).toBe(false);
});

test("the phone alias points at the stub, not the starter", () => {
  expect(phoneWorkerAlias.replacement).toMatch(/start-video-worker\.phone\.ts$/);
});

test("the phone stub throws a clear error instead of starting a worker", () => {
  expect(() => startVideoWorker("session-1")).toThrow(
    "the phone build has no browser video encoder",
  );
});
