import { describe, expect, it, vi } from "vite-plus/test";
import type { ShrinkVideoArgs } from "@justus/core";
import { createVideoEncoder, type VideoEncoderOptions } from "./create-video-encoder";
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
  const options: VideoEncoderOptions = {
    startWorker: () => {
      const fake = createFakeWorker();
      workers.push(fake);
      return fake.worker;
    },
    chooseFiles,
    keepScreenAwake,
  };
  return { encoder: createVideoEncoder(options), workers, release, keepScreenAwake, chooseFiles };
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
