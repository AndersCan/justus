import type {
  PickedVideo,
  PickedVideoItem,
  PickVideosResult,
  ShrinkVideoArgs,
  ShrinkVideoResult,
  VideoProgress,
} from "@justus/core";
import { isVideoEncoderFailure } from "@justus/core";
import { EncoderError, toFailure } from "../encoder-error";
import type { OutputStore } from "./output-store";
import type { FinishedJob, JobWriter, ShrinkJob } from "../shrink/shrink-job";
import { createProgressReporter } from "./progress-reporter";

export interface EncoderServiceOptions {
  probe(picked: { id: string; file: File }): Promise<PickedVideoItem>;
  shrink(job: ShrinkJob): Promise<FinishedJob>;
  store: OutputStore;
  now(): number;
  createId(): string;
  onProgress(progress: VideoProgress): void;
}

export interface PickedSource {
  file: File;
  item: PickedVideo;
}

export interface EncoderService {
  /** Takes over what an ended worker had picked. */
  restore(picked: PickedSource[]): void;
  pick(files: File[]): Promise<PickVideosResult>;
  shrink(args: ShrinkVideoArgs): Promise<ShrinkVideoResult>;
  cancel(id: string): Promise<void>;
  release(id: string): Promise<void>;
}

interface RunningJob {
  id: string;
  abort: AbortController;
  ended: Promise<unknown>;
}

const BITS_PER_BYTE = 8;
const MS_PER_SECOND = 1000;
/** Encoders overshoot the asked rate a little. */
const OVERSHOOT = 1.1;
/** The index, the poster and rounding. */
const SPARE_BYTES = 1024 * 1024;

export function createEncoderService(options: EncoderServiceOptions): EncoderService {
  const sources = new Map<string, PickedSource>();
  let running: RunningJob | undefined;

  const stop = async (id: string) => {
    if (running?.id !== id) {
      return;
    }
    running.abort.abort();
    await running.ended;
  };

  return {
    restore(picked) {
      picked.forEach((source) => sources.set(source.item.id, source));
    },
    async pick(files) {
      const items: PickedVideoItem[] = [];
      for (const file of files) {
        const id = options.createId();
        const item = await options.probe({ id, file });
        items.push(item);
        if (!isVideoEncoderFailure(item)) {
          // A picked file points at the disk, so keeping it holds no video in memory.
          sources.set(id, { file, item });
        }
      }
      return { items };
    },
    async shrink(args) {
      if (running) {
        return { error: "busy" };
      }
      const source = sources.get(args.id);
      if (!source) {
        return { error: "unreadable", detail: "unknown id" };
      }
      const abort = new AbortController();
      const job = runJob(options, { args, source, signal: abort.signal });
      running = { id: args.id, abort, ended: job };
      const result = await job;
      running = undefined;
      return result;
    },
    async cancel(id) {
      await stop(id);
      // The job may have ended just before the call came in.
      await options.store.remove(id);
    },
    async release(id) {
      sources.delete(id);
      await stop(id);
      await options.store.remove(id);
    },
  };
}

interface JobRequest {
  args: ShrinkVideoArgs;
  source: PickedSource;
  signal: AbortSignal;
}

/** Never throws: every failure is an answer, and leaves no output behind. */
async function runJob(
  options: EncoderServiceOptions,
  request: JobRequest,
): Promise<ShrinkVideoResult> {
  const { store } = options;
  const { id } = request.args;
  try {
    await store.remove(id);
    return await shrinkToStore(options, request);
  } catch (error) {
    await store.remove(id).catch(() => undefined);
    if (request.signal.aborted) {
      return { error: "cancelled" };
    }
    return toFailure(error, { fileName: request.source.file.name });
  }
}

async function shrinkToStore(
  options: EncoderServiceOptions,
  { args, source, signal }: JobRequest,
): Promise<ShrinkVideoResult> {
  const { store, now } = options;
  const startedAt = now();
  await requireSpace(store, bytesNeeded(args, source.item));
  const path = store.pathOf(args.id, "video.mp4");
  const posterPath = store.pathOf(args.id, "poster.jpg");
  const output = await store.openWriter(path);
  let bytes = 0;
  const writer: JobWriter = {
    ...output,
    write(data, position) {
      output.write(data, position);
      bytes = Math.max(bytes, position + data.length);
    },
  };
  const report = createProgressReporter({
    now,
    onPercent: (percent) => options.onProgress({ id: args.id, percent, bytes }),
  });
  try {
    const { encoder, poster } = await options.shrink({
      file: source.file,
      item: source.item,
      args,
      writer,
      readOutput: () => store.readFile(path),
      signal,
      onProgress: report.update,
    });
    await store.writeBlob(posterPath, poster);
    if (signal.aborted) {
      throw new EncoderError("cancelled");
    }
    const { size } = await store.readFile(path);
    report.finish();
    return { path, posterPath, bytes: size, encoder, elapsedMs: Math.round(now() - startedAt) };
  } finally {
    // An open file cannot be removed.
    writer.close();
  }
}

function bytesNeeded(args: ShrinkVideoArgs, item: PickedVideo): number {
  if (args.mode === "remux") {
    return item.bytes + SPARE_BYTES;
  }
  const bits = (args.videoBitrate + args.audioBitrate) * (item.durationMs / MS_PER_SECOND);
  return (bits / BITS_PER_BYTE) * OVERSHOOT + SPARE_BYTES;
}

async function requireSpace(store: OutputStore, bytes: number): Promise<void> {
  const free = await store.freeBytes();
  if (free !== undefined && free < bytes) {
    throw new EncoderError("no-space", `needs ${Math.round(bytes)} bytes, ${free} free`);
  }
}
