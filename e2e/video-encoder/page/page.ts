import {
  VIDEO_PROFILES,
  validateVideo,
  type ValidateResult,
  type VideoEncoder,
  type VideoProgress,
} from "@justus/core";
import type { AddVideo } from "../../../apps/web/src/add-video/create-add-video";
import type { VideoRow } from "../../../apps/web/src/add-video/video-rows";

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
  /** Picks the files in the input into the album, with the app's own add job and this server as its backend. */
  pickInto(folderId: string): Promise<string>;
  adding(): AddVideo;
  rows(): VideoRow[];
}

declare global {
  interface Window {
    encoderPage: EncoderPage;
  }
}

const input = document.querySelector("input");
const progress: EncoderPage["progress"] = [];
let loading: Promise<VideoEncoder> | undefined;

let adding: AddVideo | undefined;
let readRows: () => VideoRow[] = () => [];

async function startAdding(): Promise<AddVideo> {
  const web = await import("../../../apps/web/src/video-encoder/index");
  const { createBrowserHost } = await import("../../../apps/web/src/add-video/browser-host");
  const { createAddVideo } = await import("../../../apps/web/src/add-video/create-add-video");
  const { createKillMarker } = await import("../../../apps/web/src/add-video/kill-marker");
  const { videoRowsOf } = await import("../../../apps/web/src/add-video/video-rows");
  const host = createBrowserHost({
    createEncoder: web.browserVideoEncoder,
    openFile: web.openVideoFile,
    fetch: (url, init) => fetch(url, init),
    baseUrl: () => "",
    cancelAddVideo: () => Promise.resolve(),
  });
  const started = createAddVideo({
    host,
    marker: createKillMarker({
      getStorage: () => localStorage,
      locks: navigator.locks,
      createId: () => crypto.randomUUID(),
    }),
    readAlbums: () => Promise.resolve([]),
    cancelAddVideo: () => Promise.resolve(),
    createId: () => crypto.randomUUID(),
    isInAlbum: () => false,
    takeBackDelete: () => {},
    canAddTo: () => true,
    removeFromAlbum: (entry) => fetch(`/photos/${entry.id}`, { method: "DELETE" }),
    wait: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
    log: (message) => console.warn(message),
  });
  readRows = () => videoRowsOf(started.actor.snapshot());
  adding = started;
  return started;
}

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
  async pickInto(folderId) {
    adding ??= await startAdding();
    const files = [...(input?.files ?? [])];
    return adding.pick({ folderId, limit: files.length, files });
  },
  adding() {
    if (!adding) {
      throw new Error("nothing was picked yet");
    }
    return adding;
  },
  rows: () => readRows(),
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
