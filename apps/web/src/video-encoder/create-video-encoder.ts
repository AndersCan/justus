import {
  isVideoEncoderFailure,
  type UnreadableVideo,
  type VideoEncoder,
  type VideoProgress,
} from "@justus/core";
import { EncoderError, toFailure } from "./encoder-error";
import type { PickedSource } from "./jobs/encoder-service";
import type { EncoderCallName, EncoderCalls, WorkerReply, WorkerRequest } from "./worker-messages";

export type EncoderWorker = Pick<Worker, "postMessage" | "addEventListener" | "terminate">;

export interface VideoEncoderOptions {
  /** Downloads and starts the encoder. Called at the first pick, never before. */
  startWorker(): EncoderWorker;
  /** Empty when the person closed the picker. */
  chooseFiles(limit: number): Promise<File[]>;
  /** Answers a function that lets the screen sleep again. */
  keepScreenAwake(): () => void;
  /** Removes every file of one id when no worker is there to do it. */
  removeFiles(id: string): Promise<void>;
}

/** Long enough for a healthy job to stop. A decoder that hangs never does. */
export const STOP_TIMEOUT_MS = 3000;

interface WaitingCall {
  request: WorkerRequest;
  resolve(result: unknown): void;
  reject(error: Error): void;
}

export function createVideoEncoder(options: VideoEncoderOptions): VideoEncoder {
  const listeners = new Set<(progress: VideoProgress) => void>();
  const waiting = new Map<number, WaitingCall>();
  /** Outlives the worker, so the next one can shrink what this one picked. */
  const sources = new Map<string, PickedSource>();
  let worker: EncoderWorker | undefined;
  let lastCallId = 0;

  const endWorker = async (reason: EncoderError) => {
    worker?.terminate();
    worker = undefined;
    const calls = [...waiting.values()];
    waiting.clear();
    // Finished files of other videos stay: the app still has their paths, and releases them.
    const ids = new Set(calls.flatMap(({ request }) => idOf(request) ?? []));
    // What cannot go now goes at the next app start.
    await Promise.allSettled([...ids].map((id) => options.removeFiles(id)));
    for (const call of calls) {
      if (call.request.name === "cancel" || call.request.name === "release") {
        call.resolve(undefined);
        continue;
      }
      call.reject(reason);
    }
  };

  const onReply = (message: WorkerReply) => {
    if ("progress" in message) {
      listeners.forEach((listener) => listener(message.progress));
      return;
    }
    const call = waiting.get(message.callId);
    waiting.delete(message.callId);
    if ("crash" in message) {
      call?.reject(new Error(message.crash));
      return;
    }
    call?.resolve(message.result);
  };

  const start = () => {
    const started = options.startWorker();
    started.addEventListener("message", (event) => onReply(event.data));
    const onCrash = (reason: string) => {
      // A late event of an ended worker must not end the next one.
      if (worker === started) {
        void endWorker(new EncoderError("failed", reason));
      }
    };
    started.addEventListener("error", (event) => onCrash(event.message));
    started.addEventListener("messageerror", () => onCrash("a message could not be read"));
    if (sources.size > 0) {
      lastCallId += 1;
      const args = [...sources.values()];
      started.postMessage({ callId: lastCallId, name: "restore", args } satisfies WorkerRequest);
    }
    return started;
  };

  const call = <Name extends EncoderCallName>(name: Name, args: EncoderCalls[Name]["args"]) => {
    worker ??= start();
    const target = worker;
    lastCallId += 1;
    const callId = lastCallId;
    return new Promise<EncoderCalls[Name]["result"]>((resolve, reject) => {
      const request = { callId, name, args } as WorkerRequest;
      waiting.set(callId, { request, resolve: (result) => resolve(result as never), reject });
      target.postMessage(request);
    });
  };

  const isShrinking = (id: string) =>
    [...waiting.values()].some(({ request }) => request.name === "shrink" && idOf(request) === id);

  const stop = async (name: "cancel" | "release", id: string) => {
    if (!worker) {
      await options.removeFiles(id);
      return;
    }
    const timer = setTimeout(() => {
      if (isShrinking(id)) {
        void endWorker(new EncoderError("cancelled"));
      }
    }, STOP_TIMEOUT_MS);
    try {
      await call(name, id);
    } finally {
      clearTimeout(timer);
    }
  };

  return {
    async pickVideos({ limit }) {
      const files = (await options.chooseFiles(limit)).slice(0, limit);
      if (files.length === 0) {
        return { items: [] };
      }
      try {
        const picked = await call("pick", files);
        for (const [index, item] of picked.items.entries()) {
          const file = files[index];
          if (file && !isVideoEncoderFailure(item)) {
            sources.set(item.id, { file, item });
          }
        }
        return picked;
      } catch (error: unknown) {
        return { items: files.map(({ name }) => crashedItem(name, error)) };
      }
    },
    async shrinkVideo(args) {
      const letSleep = options.keepScreenAwake();
      try {
        return await call("shrink", args);
      } catch (error: unknown) {
        return toFailure(error);
      } finally {
        letSleep();
      }
    },
    async cancelVideo({ id }) {
      await stop("cancel", id);
    },
    async releaseVideo({ id }) {
      sources.delete(id);
      await stop("release", id);
    },
    onVideoProgress(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
}

/** The one video a request is about. */
function idOf(request: WorkerRequest): string | undefined {
  switch (request.name) {
    case "shrink":
      return request.args.id;
    case "cancel":
    case "release":
      return request.args;
    default:
      return undefined;
  }
}

function crashedItem(name: string, error: unknown): UnreadableVideo {
  return { id: crypto.randomUUID(), name, error: "failed", detail: String(error) };
}
