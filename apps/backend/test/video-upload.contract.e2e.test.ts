import fs from "node:fs";
import http from "node:http";
import type { AddressInfo } from "node:net";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, it } from "vite-plus/test";
import type { LoopbackRouteHandler } from "@ekrooh/bare/runtime";
import { createPhotoStore } from "../src/photo-store.ts";
import {
  cases,
  sendZeros,
  type PostAnswer,
  type VideoUploadWorld,
} from "./contracts/video-upload.contract.ts";
import { fakeStoreDeps } from "./fakes/fake-store-deps.ts";
import { makeCheck } from "./p2p-scenarios.ts";
import { tmpdir } from "node:os";
import { trackTmpPath } from "./tmp-dirs.ts";

const MP4 = fs.readFileSync(
  fileURLToPath(new URL("../../../packages/core/fixtures/video/clean.mp4", import.meta.url)),
);
const closers: Array<() => Promise<unknown>> = [];

/** Posts over a connection of its own; status 0 when it hung up before an answer. */
function postTo(port: number): VideoUploadWorld["post"] {
  return (url, options) =>
    new Promise<PostAnswer>((resolve, reject) => {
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
          response.on("data", (chunk: Uint8Array) => chunks.push(chunk));
          response.on("end", () => {
            answer = { status: response.statusCode ?? 0, text: Buffer.concat(chunks).toString() };
            if (zerosAfter === undefined) {
              resolve(answer);
              request.destroy();
            }
          });
        },
      );
      request.on("error", (error) => (hasHungUp || answer ? undefined : reject(error)));
      request.write(body.subarray(0, stopAfter));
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

async function createWorld(): Promise<VideoUploadWorld> {
  const root = trackTmpPath(fs.mkdtempSync(path.join(tmpdir(), "justus-video-upload-")));
  const routes = new Map<string, LoopbackRouteHandler>();
  const server = http.createServer((req, res) => {
    const [route = ""] = (req.url ?? "").split("?");
    routes.get(`${req.method} ${route}`)?.(req as never, res as never);
  });
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  const deps = fakeStoreDeps({ videoSwitch: "on", fs: fs as never, storageDir: root });
  const store = createPhotoStore(deps);
  await store.ready();
  closers.push(async () => {
    server.closeAllConnections();
    await new Promise((done) => server.close(done));
    await store.close();
    fs.rmSync(root, { recursive: true, force: true });
  });
  const dir = path.join(deps.cacheDir, "uploads");
  fs.mkdirSync(dir);
  const { port } = server.address() as AddressInfo;
  return {
    fs: fs as never,
    path,
    dir,
    server: {
      registerRoute: (method, route, handler) => routes.set(`${method} ${route}`, handler),
    },
    store,
    mp4: MP4,
    post: postTo(port),
  };
}

describe("video upload over node http", () => {
  afterEach(async () => {
    for (const close of closers.splice(0)) {
      await close();
    }
  });

  it.each(cases)("$name", async ({ run }) => {
    await run(await createWorld(), makeCheck());
  });
});
