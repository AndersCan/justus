import type { UnreadableVideo, VideoEncoder, VideoProgress } from "@justus/core";
import type { EncoderCallName, EncoderCalls, WorkerReply, WorkerRequest } from "./worker-messages";

export type EncoderWorker = Pick<Worker, "postMessage" | "addEventListener" | "terminate">;

export interface VideoEncoderOptions {
  /** Downloads and starts the encoder. Called at the first pick, never before. */
  startWorker(): EncoderWorker;
  /** Empty when the person closed the picker. */
  chooseFiles(limit: number): Promise<File[]>;
  /** Answers a function that lets the screen sleep again. */
  keepScreenAwake(): () => void;
}

interface WaitingCall {
  resolve(result: unknown): void;
  reject(error: Error): void;
}

export function createVideoEncoder(options: VideoEncoderOptions): VideoEncoder {
  const listeners = new Set<(progress: VideoProgress) => void>();
  const waiting = new Map<number, WaitingCall>();
  let worker: EncoderWorker | undefined;
  let lastCallId = 0;

  const onCrash = (reason: string) => {
    worker?.terminate();
    worker = undefined;
    for (const call of waiting.values()) {
      call.reject(new Error(reason));
    }
    waiting.clear();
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
    started.addEventListener("error", (event) => onCrash(event.message));
    started.addEventListener("messageerror", () => onCrash("a message could not be read"));
    return started;
  };

  const call = <Name extends EncoderCallName>(name: Name, args: EncoderCalls[Name]["args"]) => {
    worker ??= start();
    const target = worker;
    lastCallId += 1;
    const callId = lastCallId;
    return new Promise<EncoderCalls[Name]["result"]>((resolve, reject) => {
      waiting.set(callId, { resolve: (result) => resolve(result as never), reject });
      target.postMessage({ callId, name, args } as WorkerRequest);
    });
  };

  return {
    async pickVideos({ limit }) {
      const files = (await options.chooseFiles(limit)).slice(0, limit);
      if (files.length === 0) {
        return { items: [] };
      }
      return call("pick", files).catch((error: unknown) => ({
        items: files.map(({ name }) => crashedItem(name, error)),
      }));
    },
    async shrinkVideo(args) {
      const letSleep = options.keepScreenAwake();
      try {
        return await call("shrink", args);
      } catch (error) {
        return { error: "failed", detail: String(error) };
      } finally {
        letSleep();
      }
    },
    async cancelVideo({ id }) {
      // No worker means no job and no file.
      await (worker && call("cancel", id));
    },
    async releaseVideo({ id }) {
      await (worker && call("release", id));
    },
    onVideoProgress(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
}

function crashedItem(name: string, error: unknown): UnreadableVideo {
  return { id: crypto.randomUUID(), name, error: "failed", detail: String(error) };
}
