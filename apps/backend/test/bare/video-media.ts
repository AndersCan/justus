/**
 * Bare twin of `../video-media.contract.e2e.test.ts`: the real loopback server (bare-http1).
 * Nothing here may import `node:*` or vitest.
 */
import http from "bare-http1";
import { createLoopbackServer } from "@ekrooh/bare/runtime";
import type { DriveWorld } from "../contracts/drive-store.contract.ts";
import type {
  VideoAnswer,
  VideoMediaWorld,
  VideoRequest,
} from "../contracts/video-media.contract.ts";

export type BareVideoMedia = {
  world(drives: DriveWorld): VideoMediaWorld;
  destroy(): Promise<void>;
};

export async function bareVideoMedia(): Promise<BareVideoMedia> {
  const server = createLoopbackServer({ auth: false, port: 0 });
  const { port } = await server.credentials();

  function get(path: string, request: VideoRequest = {}): Promise<VideoAnswer> {
    const { range, leaveAfter, pause } = request;
    return new Promise((resolve, reject) => {
      const headers: Record<string, string> = range ? { range } : {};
      let answered = false;
      const sent = http.request({ host: "127.0.0.1", port, path, headers, agent: false }, (res) => {
        answered = true;
        const chunks: Uint8Array[] = [];
        let bytes = 0;
        let paused = false;
        const finish = (end: VideoAnswer["end"]) =>
          resolve({
            status: res.statusCode ?? 0,
            headers: res.headers as VideoAnswer["headers"],
            body: new Uint8Array(Buffer.concat(chunks)),
            end,
          });
        res.on("data", (data: unknown) => {
          const chunk = data as Uint8Array;
          chunks.push(chunk);
          bytes += chunk.length;
          if (leaveAfter !== undefined && bytes >= leaveAfter) {
            finish("left");
            sent.destroy();
            return;
          }
          if (!pause || paused || bytes < pause.at) return;
          paused = true;
          res.pause();
          pause.onPaused?.();
          void pause.until.then(() => res.resume());
        });
        res.on("end", () => finish("whole"));
        res.on("error", () => finish("cut"));
        // bare-http1 tells only the request about a lost connection. An answer that arrived in full has let go of its socket.
        sent.on("close", () => {
          if ((res as { socket?: unknown }).socket) finish("cut");
        });
      });
      sent.on("error", (error: Error) => {
        if (!answered) reject(error);
      });
      sent.end();
    });
  }

  return {
    world: (drives) => ({ drives, server, get }),
    destroy: () => new Promise((done) => server.close(() => done())),
  };
}
