import { describe, expect, it } from "vite-plus/test";
import type { PickedVideo, PickedVideoItem, ShrinkVideoArgs, VideoProgress } from "@justus/core";
import { EncoderError } from "../encoder-error";
import type { FinishedJob, ShrinkJob } from "../shrink/shrink-job";
import {
  createEncoderService,
  type EncoderService,
  type EncoderServiceOptions,
} from "./encoder-service";
import type { OutputStore } from "./output-store";

const flush = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

const gate = () => {
  let open = () => {};
  const promise = new Promise<void>((resolve) => {
    open = () => resolve();
  });
  return { promise, open };
};

const createFakeStore = (freeBytes: number | undefined) => {
  const files = new Map<string, Uint8Array<ArrayBuffer>>();
  const store: OutputStore = {
    pathOf: (id, fileName) => `${id}/${fileName}`,
    openWriter: async (path) => {
      files.set(path, new Uint8Array(0));
      return {
        write: (data, position) => {
          const current = files.get(path) ?? new Uint8Array(0);
          const next = new Uint8Array(Math.max(current.length, position + data.length));
          next.set(current);
          next.set(data, position);
          files.set(path, next);
        },
        read: () => new Uint8Array(),
        truncate: () => undefined,
        close: () => undefined,
      };
    },
    writeBlob: async (path, blob) => {
      files.set(path, new Uint8Array(await blob.arrayBuffer()));
    },
    readFile: async (path) => {
      const bytes = files.get(path);
      if (!bytes) {
        throw new Error(`missing ${path}`);
      }
      return new File([bytes], path);
    },
    remove: async (id) => {
      for (const path of [...files.keys()]) {
        if (path.startsWith(`${id}/`)) {
          files.delete(path);
        }
      }
    },
    freeBytes: async () => freeBytes,
  };
  return { store, files };
};

const outputsOf = (files: Map<string, Uint8Array<ArrayBuffer>>, id: string) =>
  [...files.keys()].filter((path) => path.startsWith(`${id}/`));

const finish = (job: ShrinkJob): FinishedJob => {
  job.writer.write(new Uint8Array([1, 2, 3]), 0);
  return { encoder: "fake", poster: new Blob(["poster"]) };
};

/** Runs until the gate opens or the job is cancelled. */
const hold = (wait: Promise<void>) => async (job: ShrinkJob) => {
  if (!job.signal.aborted) {
    await new Promise<void>((resolve) => {
      job.signal.addEventListener("abort", () => resolve());
      void wait.then(() => resolve());
    });
  }
  return finish(job);
};

const makeService = (options: Partial<EncoderServiceOptions> = {}, freeBytes?: number) => {
  const { store, files } = createFakeStore(freeBytes);
  const progress: VideoProgress[] = [];
  let ids = 0;
  const service = createEncoderService({
    probe: async ({ id, file }): Promise<PickedVideoItem> =>
      file.name.startsWith("bad")
        ? { id, name: file.name, error: "unreadable", detail: "no video" }
        : ({ id, name: file.name, bytes: 1000, durationMs: 2000 } as PickedVideoItem),
    shrink: async (job) => finish(job),
    store,
    now: () => 0,
    createId: () => `id-${++ids}`,
    onProgress: (p) => progress.push(p),
    ...options,
  });
  return { service, files, progress };
};

const args = (id: string): ShrinkVideoArgs => ({
  id,
  mode: "encode",
  videoBitrate: 1000,
  audioBitrate: 128,
  width: 640,
  height: 360,
  maxFps: 30,
  keyframeSeconds: 2,
});

const pickIds = async (service: EncoderService, names: string[]) => {
  const { items } = await service.pick(names.map((name) => new File(["x"], name)));
  return items.map((item) => item.id);
};

describe("encoder service", () => {
  it("answers busy to a second shrink while one runs", async () => {
    const g = gate();
    const { service } = makeService({ shrink: hold(g.promise) });
    const [a, b] = await pickIds(service, ["a.mov", "b.mov"]);
    const first = service.shrink(args(a));
    await flush();
    expect(await service.shrink(args(b))).toMatchObject({ error: "busy" });
    g.open();
    expect(await first).toMatchObject({ encoder: "fake" });
  });

  it("cancel mid-job gives cancelled, removes output, and the id can shrink again", async () => {
    const g = gate();
    const { service, files } = makeService({ shrink: hold(g.promise) });
    const [id] = await pickIds(service, ["a.mov"]);
    const running = service.shrink(args(id));
    await flush();
    await service.cancel(id);
    expect(await running).toMatchObject({ error: "cancelled" });
    expect(outputsOf(files, id)).toHaveLength(0);
    g.open();
    expect(await service.shrink(args(id))).toMatchObject({ encoder: "fake", bytes: 3 });
  });

  it("cancel while idle does nothing", async () => {
    const { service } = makeService();
    await expect(service.cancel("nobody")).resolves.toBeUndefined();
  });

  it("release twice is safe and leaves the id unknown", async () => {
    const { service, files } = makeService();
    const [id] = await pickIds(service, ["a.mov"]);
    await service.shrink(args(id));
    await service.release(id);
    await service.release(id);
    expect(outputsOf(files, id)).toHaveLength(0);
    expect(await service.shrink(args(id))).toMatchObject({ error: "unreadable" });
  });

  it("release during a job cancels it and removes its output", async () => {
    const g = gate();
    const { service, files } = makeService({ shrink: hold(g.promise) });
    const [id] = await pickIds(service, ["a.mov"]);
    const running = service.shrink(args(id));
    await flush();
    await service.release(id);
    expect(await running).toMatchObject({ error: "cancelled" });
    expect(outputsOf(files, id)).toHaveLength(0);
    expect(await service.shrink(args(id))).toMatchObject({ error: "unreadable" });
  });

  it("cancel just after the job ended removes the output and keeps the source", async () => {
    const { service, files } = makeService();
    const [id] = await pickIds(service, ["a.mov"]);
    await service.shrink(args(id));
    await service.cancel(id);
    expect(outputsOf(files, id)).toHaveLength(0);
    expect(await service.shrink(args(id))).toMatchObject({ encoder: "fake" });
  });

  it("gives no-space before shrink is called", async () => {
    let called = false;
    const { service } = makeService(
      {
        shrink: async (job) => {
          called = true;
          return finish(job);
        },
      },
      0,
    );
    const [id] = await pickIds(service, ["a.mov"]);
    expect(await service.shrink(args(id))).toMatchObject({ error: "no-space" });
    expect(called).toBe(false);
  });

  it("a failing job removes its output and gives the code", async () => {
    const { service, files } = makeService({
      shrink: async (job) => {
        job.writer.write(new Uint8Array([1]), 0);
        throw new EncoderError("unsupported-source", "no codec");
      },
    });
    const [id] = await pickIds(service, ["a.mov"]);
    expect(await service.shrink(args(id))).toMatchObject({ error: "unsupported-source" });
    expect(outputsOf(files, id)).toHaveLength(0);
  });

  it("a bad file among good ones is marked, the good ones still shrink", async () => {
    const { service } = makeService();
    const { items } = await service.pick(
      ["a.mov", "bad.mov", "c.mov"].map((name) => new File(["x"], name)),
    );
    expect(items.map((item) => "error" in item)).toEqual([false, true, false]);
    expect(await service.shrink(args(items[0].id))).toMatchObject({ encoder: "fake" });
  });

  it("shrinks what an ended worker had picked", async () => {
    const { service } = makeService();
    const item = { id: "old", name: "a.mov", bytes: 1000, durationMs: 2000 } as PickedVideo;
    service.restore([{ file: new File(["x"], "a.mov"), item }]);
    expect(await service.shrink(args("old"))).toMatchObject({ encoder: "fake" });
  });

  it("an unknown id is unreadable", async () => {
    const { service } = makeService();
    expect(await service.shrink(args("nope"))).toMatchObject({ error: "unreadable" });
  });

  it("progress ends at 100", async () => {
    const { service, progress } = makeService();
    const [id] = await pickIds(service, ["a.mov"]);
    await service.shrink(args(id));
    expect(progress.at(-1)).toEqual({ id, percent: 100, bytes: 3 });
  });

  it("progress counts what was made, though the file has none of it yet", async () => {
    function shrink(job: ShrinkJob) {
      job.onPiece(700);
      job.onPiece(300);
      job.onProgress(0.5);
      return Promise.resolve(finish(job));
    }
    const { service, progress } = makeService({ shrink });
    const [id] = await pickIds(service, ["a.mov"]);
    await service.shrink(args(id));
    expect(progress[0]).toEqual({ id, percent: 50, bytes: 1000 });
  });
});
