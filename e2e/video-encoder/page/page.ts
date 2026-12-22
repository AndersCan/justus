import {
  VIDEO_PROFILES,
  validateVideo,
  type ValidateResult,
  type VideoEncoder,
  type VideoProgress,
} from "@justus/core";

/** What the specs call through `page.evaluate`. */
export interface EncoderPage {
  /** Resolves once the lazy encoder module is loaded. */
  load(): Promise<VideoEncoder>;
  /** What the app does when it starts. */
  clearLeftovers(): Promise<void>;
  progress: Array<VideoProgress & { at: number }>;
  /** Streams a staged file to the test server, which writes it to disk. */
  save(path: string, name: string): Promise<void>;
  /** What the backend will say when this file is added to an album. */
  validate(path: string): Promise<ValidateResult>;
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
  async clearLeftovers() {
    const { clearVideoLeftovers } = await import("../../../apps/web/src/video-encoder/index");
    await clearVideoLeftovers();
  },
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
  async validate(path) {
    const { openVideoFile } = await import("../../../apps/web/src/video-encoder/index");
    const file = await openVideoFile(path);
    const read = async (offset: number, length: number) =>
      new Uint8Array(await file.slice(offset, offset + length).arrayBuffer());
    return validateVideo({ size: file.size, read }, { profile: VIDEO_PROFILES.default });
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
