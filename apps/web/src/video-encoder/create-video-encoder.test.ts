import { afterEach, describe, expect, it, vi } from "vite-plus/test";
import type { ShrinkVideoArgs } from "@justus/core";
import {
  createVideoEncoder,
  STOP_TIMEOUT_MS,
  type VideoEncoderOptions,
} from "./create-video-encoder";
import type { EncoderWorker } from "./create-video-encoder";
import type { WorkerRequest } from "./worker-messages";

const flush = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

interface FakeWorker {
  worker: EncoderWorker;
  posted: WorkerRequest[];
  terminate: ReturnType<typeof vi.fn>;
  emit(type: string, event: unknown): void;
}

const createFakeWorker = (): FakeWorker => {
  const posted: WorkerRequest[] = [];
  const handlers = new Map<string, ((event: unknown) => void)[]>();
  const terminate = vi.fn();
  const worker = {
    postMessage: (message: WorkerRequest) => {
      posted.push(message);
    },
    addEventListener: (type: string, handler: (event: unknown) => void) => {
      handlers.set(type, [...(handlers.get(type) ?? []), handler]);
    },
    terminate,
  };
  return {
    worker: worker as unknown as EncoderWorker,
    posted,
    terminate,
    emit: (type, event) => {
      for (const handler of handlers.get(type) ?? []) {
        handler(event);
      }
    },
  };
};

/** Answers the newest request the page posted. */
const answer = (fake: FakeWorker, result: unknown) => {
  const last = fake.posted.at(-1);
  if (!last) {
    throw new Error("nothing posted");
  }
  fake.emit("message", { data: { callId: last.callId, result } });
};

const setup = (files: File[] = []) => {
  const workers: FakeWorker[] = [];
  const release = vi.fn();
  const keepScreenAwake = vi.fn(() => release);
  const chooseFiles = vi.fn(async (_limit: number) => files);
  const removed: string[] = [];
  const options: VideoEncoderOptions = {
    startWorker: () => {
      const fake = createFakeWorker();
      workers.push(fake);
      return fake.worker;
    },
    chooseFiles,
    keepScreenAwake,
    removeFiles: async (id) => {
      removed.push(id);
    },
  };
  const encoder = createVideoEncoder(options);
  return { encoder, workers, release, keepScreenAwake, chooseFiles, removed };
};

const shrinkArgs: ShrinkVideoArgs = {
  id: "a",
  mode: "encode",
  videoBitrate: 1000,
  audioBitrate: 128,
  width: 640,
  height: 360,
  maxFps: 30,
  keyframeSeconds: 2,
};

describe("video encoder client", () => {
  it("an empty pick answers no items and never starts a worker", async () => {
    const { encoder, workers } = setup([]);
    expect(await encoder.pickVideos({ limit: 3 })).toEqual({ items: [] });
    expect(workers).toHaveLength(0);
  });

  it("applies the limit to the picked files", async () => {
    const files = ["1", "2", "3", "4"].map((name) => new File(["x"], `${name}.mov`));
    const { encoder, workers } = setup(files);
    void encoder.pickVideos({ limit: 2 });
    await flush();
    const request = workers[0]?.posted[0];
    expect(request?.name).toBe("pick");
    expect(request?.args).toHaveLength(2);
  });

  it("cancel and release before any pick start no worker", async () => {
    const { encoder, workers } = setup();
    await encoder.cancelVideo({ id: "a" });
    await encoder.releaseVideo({ id: "a" });
    expect(workers).toHaveLength(0);
  });

  it("a worker error fails waiting calls and the next pick starts a second worker", async () => {
    const { encoder, workers } = setup([new File(["x"], "a.mov")]);
    const picking = encoder.pickVideos({ limit: 1 });
    const shrinking = encoder.shrinkVideo(shrinkArgs);
    await flush();
    workers[0]?.emit("error", { message: "boom" });

    const picked = await picking;
    expect(picked.items).toHaveLength(1);
    expect(picked.items[0]).toMatchObject({ name: "a.mov", error: "failed" });
    expect(await shrinking).toMatchObject({ error: "failed" });

    void encoder.pickVideos({ limit: 1 });
    await flush();
    expect(workers).toHaveLength(2);
    expect(workers[0]?.terminate).toHaveBeenCalledTimes(1);
  });

  it("releases the screen lock after a successful shrink", async () => {
    const { encoder, workers, keepScreenAwake, release } = setup();
    const shrinking = encoder.shrinkVideo(shrinkArgs);
    await flush();
    answer(workers[0] as FakeWorker, { encoder: "fake", path: "a/video.mp4" });
    await shrinking;
    expect(keepScreenAwake).toHaveBeenCalledTimes(1);
    expect(release).toHaveBeenCalledTimes(1);
  });

  it("releases the screen lock after a crash", async () => {
    const { encoder, workers, release } = setup();
    const shrinking = encoder.shrinkVideo(shrinkArgs);
    await flush();
    workers[0]?.emit("error", { message: "boom" });
    await shrinking;
    expect(release).toHaveBeenCalledTimes(1);
  });

  it("progress reaches listeners until unsubscribed", async () => {
    const { encoder, workers } = setup();
    const first = vi.fn();
    const second = vi.fn();
    const off = encoder.onVideoProgress(first);
    encoder.onVideoProgress(second);
    void encoder.shrinkVideo(shrinkArgs);
    await flush();
    const worker = workers[0] as FakeWorker;

    worker.emit("message", { data: { progress: { id: "a", percent: 10 } } });
    off();
    worker.emit("message", { data: { progress: { id: "a", percent: 20 } } });

    expect(first).toHaveBeenCalledTimes(1);
    expect(first).toHaveBeenLastCalledWith({ id: "a", percent: 10 });
    expect(second).toHaveBeenCalledTimes(2);
    expect(second).toHaveBeenLastCalledWith({ id: "a", percent: 20 });
  });
});

describe("a worker that hangs or crashes", () => {
  afterEach(() => vi.useRealTimers());

  it("cancel ends a worker that never answers, and removes the output", async () => {
    vi.useFakeTimers();
    const { encoder, workers, removed } = setup();
    const shrinking = encoder.shrinkVideo(shrinkArgs);
    const cancelling = encoder.cancelVideo({ id: "a" });
    await vi.advanceTimersByTimeAsync(STOP_TIMEOUT_MS);
    await cancelling;
    expect(await shrinking).toMatchObject({ error: "cancelled" });
    expect(workers[0]?.terminate).toHaveBeenCalledTimes(1);
    expect(removed).toEqual(["a"]);
  });

  it("cancel leaves a worker alone that answers in time", async () => {
    vi.useFakeTimers();
    const { encoder, workers, removed } = setup();
    void encoder.shrinkVideo(shrinkArgs);
    const cancelling = encoder.cancelVideo({ id: "a" });
    answer(workers[0] as FakeWorker, undefined);
    await cancelling;
    await vi.advanceTimersByTimeAsync(STOP_TIMEOUT_MS);
    expect(workers[0]?.terminate).not.toHaveBeenCalled();
    expect(removed).toEqual([]);
  });

  it("a slow cancel of one video does not end the job of another", async () => {
    vi.useFakeTimers();
    const { encoder, workers } = setup();
    void encoder.shrinkVideo(shrinkArgs);
    void encoder.cancelVideo({ id: "b" });
    await vi.advanceTimersByTimeAsync(STOP_TIMEOUT_MS);
    expect(workers[0]?.terminate).not.toHaveBeenCalled();
  });

  it("a crash removes the files of the running job, before its answer", async () => {
    const { encoder, workers, removed } = setup();
    const shrinking = encoder.shrinkVideo(shrinkArgs);
    workers[0]?.emit("error", { message: "boom" });
    await shrinking;
    expect(removed).toEqual(["a"]);
  });

  it("releases a finished video after a crash without a new worker", async () => {
    const { encoder, workers, removed } = setup();
    const shrinking = encoder.shrinkVideo(shrinkArgs);
    answer(workers[0] as FakeWorker, { encoder: "fake", path: "a/video.mp4" });
    await shrinking;
    workers[0]?.emit("error", { message: "boom" });
    expect(removed).toEqual([]);
    await encoder.releaseVideo({ id: "a" });
    expect(removed).toEqual(["a"]);
    expect(workers).toHaveLength(1);
  });

  it("a late error of an ended worker does not end the next one", async () => {
    const { encoder, workers } = setup();
    const first = encoder.shrinkVideo(shrinkArgs);
    workers[0]?.emit("error", { message: "boom" });
    await first;
    void encoder.shrinkVideo(shrinkArgs);
    workers[0]?.emit("error", { message: "boom again" });
    expect(workers[1]?.terminate).not.toHaveBeenCalled();
  });

  it("the next worker knows the videos that were picked and not released", async () => {
    const files = [new File(["x"], "a.mov"), new File(["y"], "b.mov")];
    const { encoder, workers } = setup(files);
    const picking = encoder.pickVideos({ limit: 2 });
    await flush();
    answer(workers[0] as FakeWorker, { items: [{ id: "a" }, { id: "b" }] });
    await picking;
    void encoder.releaseVideo({ id: "a" });
    workers[0]?.emit("error", { message: "boom" });
    void encoder.shrinkVideo({ ...shrinkArgs, id: "b" });
    expect(workers[1]?.posted.map(({ name }) => name)).toEqual(["restore", "shrink"]);
    expect(workers[1]?.posted[0]?.args).toEqual([{ file: files[1], item: { id: "b" } }]);
  });
});
