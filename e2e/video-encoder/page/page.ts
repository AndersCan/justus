import type { VideoEncoder, VideoProgress } from "@justus/core";

/** What the specs call through `page.evaluate`. */
export interface EncoderPage {
  /** Resolves once the lazy encoder module is loaded. */
  load(): Promise<VideoEncoder>;
  progress: Array<VideoProgress & { at: number }>;
  /** Streams a staged file to the test server, which writes it to disk. */
  save(path: string, name: string): Promise<void>;
  canEncodeAac(): Promise<boolean>;
}

declare global {
  interface Window {
    encoderPage: EncoderPage;
  }
}

const input = document.querySelector("input");
const progress: EncoderPage["progress"] = [];
let loading: Promise<VideoEncoder> | undefined;

async function start(): Promise<VideoEncoder> {
  const { browserVideoEncoder } = await import("../../../apps/web/src/video-encoder/index");
  const encoder = browserVideoEncoder({ chooseFiles: async () => [...(input?.files ?? [])] });
  encoder.onVideoProgress((step) => progress.push({ ...step, at: performance.now() }));
  return encoder;
}

window.encoderPage = {
  progress,
  load: () => (loading ??= start()),
  async save(path, name) {
    const { openVideoFile } = await import("../../../apps/web/src/video-encoder/index");
    const response = await fetch(`/save/${name}`, {
      method: "PUT",
      body: await openVideoFile(path),
    });
    if (!response.ok) {
      throw new Error(`saving answered ${response.status}`);
    }
  },
  async canEncodeAac() {
    const { supported } = await AudioEncoder.isConfigSupported({
      codec: "mp4a.40.2",
      sampleRate: 48_000,
      numberOfChannels: 2,
      bitrate: 96_000,
    });
    return supported === true;
  },
};
