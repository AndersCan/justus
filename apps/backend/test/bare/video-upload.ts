/**
 * Bare twin of `../video-upload.contract.e2e.test.ts`: the real loopback server (bare-http1), the
 * real drives and bare-fs. Nothing here may import `node:*` or vitest.
 */
import http from "bare-http1";
import bareFs from "bare-fs";
import path from "bare-path";
import { createLoopbackServer } from "@ekrooh/bare/runtime";
import {
  sendZeros,
  type PostAnswer,
  type VideoUploadWorld,
} from "../contracts/video-upload.contract.ts";
import type { Files } from "../../src/ports/files.ts";
import { bareNet } from "./net.ts";

/** Posts over a connection of its own; status 0 when it hung up before an answer. */
function postTo(port: number): VideoUploadWorld["post"] {
  return (url, options) =>
    new Promise((resolve, reject) => {
      const { body, stopAfter = body.length, zerosAfter } = options;
      const length: Record<string, string> =
        zerosAfter === undefined
          ? { "content-length": String(body.length) }
          : { connection: "keep-alive" };
      const headers = { ...length, ...options.headers };
      let hasHungUp = false;
      let answer: PostAnswer | undefined;
      const request = http.request(
        { host: "127.0.0.1", port, path: url, method: "POST", headers, agent: false },
        (response) => {
          const chunks: Uint8Array[] = [];
          response.on("data", (chunk: unknown) => chunks.push(chunk as Uint8Array));
          response.on("end", () => {
            answer = { status: response.statusCode ?? 0, text: Buffer.concat(chunks).toString() };
            if (zerosAfter === undefined) {
              resolve(answer);
              request.destroy();
            }
          });
        },
      );
      request.on("error", (error: Error) => (hasHungUp || answer ? undefined : reject(error)));
      request.write(Buffer.from(body.subarray(0, stopAfter)));
      if (zerosAfter !== undefined) {
        const countSent = sendZeros(request, zerosAfter);
        request.on("close", () =>
          resolve({ status: 0, text: "", ...answer, zerosSent: countSent() }),
        );
      } else if (stopAfter === body.length) {
        request.end();
      }
      void options.hangUp?.then(() => {
        hasHungUp = true;
        request.destroy();
        resolve({ status: 0, text: "" });
      });
    });
}

export interface BareVideoUploadOptions {
  /** A folder of its own. */
  root: string;
  mp4Path: string;
}

export async function bareVideoUpload(
  options: BareVideoUploadOptions,
): Promise<{ world: VideoUploadWorld; destroy: () => Promise<void> }> {
  const server = createLoopbackServer({ auth: false, port: 0 });
  const { port } = await server.credentials();
  const net = await bareNet(options.root);
  const { store, storageDir } = await net.peer("adder", undefined, { videoSwitch: "on" });
  const dir = path.join(storageDir, "cache", "uploads");
  const fs: Files = bareFs;
  fs.mkdirSync(dir, { recursive: true });
  const mp4 = fs.readFileSync(options.mp4Path) as Uint8Array;
  return {
    world: { fs, path, dir, server, store, mp4, post: postTo(port) },
    destroy: async () => {
      await new Promise<void>((done) => server.close(() => done()));
      await net.destroy();
    },
  };
}
