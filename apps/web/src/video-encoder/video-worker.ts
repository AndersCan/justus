import type { ShrinkVideoArgs } from "@justus/core";
import { canEncodeAudio } from "mediabunny";
import { avcCodecString } from "./picture/avc-level";
import { createEncoderService, type EncoderService } from "./jobs/encoder-service";
import { createOutputStore } from "./jobs/output-store";
import { probeSource } from "./source/probe-source";
import { sessionLockName } from "./jobs/session-folder";
import type { ShrinkDevice } from "./shrink/shrink-job";
import { shrinkVideo } from "./shrink/shrink-video";
import type { WorkerReply, WorkerRequest } from "./worker-messages";

const PROBE_BITRATE = 5_000_000;
const PROBE_FPS = 30;

const sessionId = crypto.randomUUID();
const getRoot = () => navigator.storage.getDirectory();
const reply = (message: WorkerReply) => postMessage(message);

const device: ShrinkDevice = {
  createCanvas: (width, height) => new OffscreenCanvas(width, height),
  canEncodeAudio: () => canEncodeAudio("aac"),
};

const service: EncoderService = createEncoderService({
  probe: (picked) => probeSource(picked, { canEncodeVideo }),
  shrink: (job) => shrinkVideo(job, device),
  store: createOutputStore({ getRoot, sessionId, estimate: () => navigator.storage.estimate() }),
  now: () => performance.now(),
  createId: () => crypto.randomUUID(),
  onProgress: (progress) => reply({ progress }),
});

// Never let go: the lock tells other tabs that this session's files are in use.
void navigator.locks.request(sessionLockName(sessionId), () => new Promise<never>(() => {}));

addEventListener("message", (event: MessageEvent<WorkerRequest>) => {
  const { callId } = event.data;
  answer(event.data).then(
    (result) => reply({ callId, result }),
    (error: unknown) => reply({ callId, crash: String(error) }),
  );
});

function answer(request: WorkerRequest) {
  switch (request.name) {
    case "pick":
      return service.pick(request.args);
    case "shrink":
      return service.shrink(request.args satisfies ShrinkVideoArgs);
    case "cancel":
      return service.cancel(request.args);
    case "release":
      return service.release(request.args);
  }
}

/** False too when the private file storage is closed, as in some private windows. */
async function canEncodeVideo(size: { width: number; height: number }): Promise<boolean> {
  try {
    await getRoot();
    const codec = avcCodecString({ ...size, framesPerSecond: PROBE_FPS, bitrate: PROBE_BITRATE });
    const config = { ...size, codec, framerate: PROBE_FPS, bitrate: PROBE_BITRATE };
    const { supported } = await VideoEncoder.isConfigSupported(config);
    return supported === true;
  } catch {
    return false;
  }
}
