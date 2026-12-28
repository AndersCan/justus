import fs from "node:fs";
import http from "node:http";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import type { LoopbackRouteHandler } from "@ekrooh/bare/runtime";
import { afterEach, beforeEach, describe, expect, it } from "vite-plus/test";
import {
  ORIGINAL_UPLOAD_ROUTE,
  type OriginalUploadDeps,
  registerOriginalUploadRoute,
} from "../src/originals/upload-original.ts";

const THUMB = Buffer.from("small");
const PHOTO = Buffer.alloc(200_000, 7);
const BODY = Buffer.concat([THUMB, PHOTO]);

let root: string;
let stagingFolder: string;
let server: http.Server;
let port: number;
let handle: LoopbackRouteHandler | undefined;

beforeEach(async () => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), "justus-original-upload-"));
  stagingFolder = path.join(root, "imports/originals");
  server = http.createServer((req, res) => handle?.(req as never, res as never));
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  port = (server.address() as AddressInfo).port;
});
afterEach(async () => {
  server.closeAllConnections();
  await new Promise((done) => server.close(done));
  fs.rmSync(root, { recursive: true, force: true });
});

function mount(over: Partial<OriginalUploadDeps> = {}) {
  registerOriginalUploadRoute({
    server: {
      registerRoute(method, route, handler) {
        expect([method, route]).toEqual(["POST", ORIGINAL_UPLOAD_ROUTE]);
        handle = handler;
      },
    },
    stagingFolder,
    fs: fs as never,
    path,
    freeBytes: () => 2 ** 40,
    newId: () => "u1",
    log: () => {},
    ...over,
  });
}

function staged(): string[] {
  return fs.existsSync(stagingFolder) ? fs.readdirSync(stagingFolder).toSorted() : [];
}

interface SendOptions {
  query?: string;
  headers?: http.OutgoingHttpHeaders;
  /** Leaves the request open after the body. */
  isOpen?: boolean;
}

function send(body: Uint8Array, options: SendOptions = {}) {
  const { query = `?thumb=${THUMB.length}`, headers = {}, isOpen = false } = options;
  let request!: http.ClientRequest;
  const answer = new Promise<{ status: number | undefined; body: unknown }>((resolve, reject) => {
    const target = { host: "127.0.0.1", port, path: `${ORIGINAL_UPLOAD_ROUTE}${query}` };
    request = http.request({ ...target, method: "POST", headers }, (response) => {
      let text = "";
      response.on("data", (chunk) => (text += String(chunk)));
      response.on("end", () => resolve({ status: response.statusCode, body: JSON.parse(text) }));
    });
    request.on("error", reject);
    if (isOpen) request.write(body);
    else request.end(body);
  });
  return { answer, request };
}

async function until(isTrue: () => boolean): Promise<void> {
  for (let turn = 0; !isTrue() && turn < 200; turn += 1) {
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  expect(isTrue()).toBe(true);
}

describe("the upload of an original", () => {
  it("puts the grid picture and the untouched photo in the staging folder", async () => {
    mount();
    const file = path.join(stagingFolder, "upload-u1.bin");
    const thumb = path.join(stagingFolder, "upload-u1-thumb.jpg");
    expect(await send(BODY).answer).toEqual({
      status: 200,
      body: { ok: true, path: file, thumb },
    });
    expect(fs.readFileSync(file).equals(PHOTO)).toBe(true);
    expect(fs.readFileSync(thumb).equals(THUMB)).toBe(true);
  });

  it("takes a photo without a grid picture", async () => {
    mount();
    const file = path.join(stagingFolder, "upload-u1.bin");
    const answered = await send(PHOTO, { query: "" }).answer;
    expect(answered.body).toEqual({ ok: true, path: file });
    expect(staged()).toEqual(["upload-u1.bin"]);
  });

  it("writes the photo as it arrives, not once it is all here", async () => {
    mount();
    const { request, answer } = send(BODY, { isOpen: true });
    const file = path.join(stagingFolder, "upload-u1.bin");
    await until(() => fs.existsSync(file) && fs.statSync(file).size === PHOTO.length);
    request.end("tail");
    expect((await answer).status).toBe(200);
    expect(fs.statSync(file).size).toBe(PHOTO.length + 4);
  });

  it("refuses a page of another origin and stores nothing", async () => {
    mount();
    const answered = await send(BODY, { headers: { Origin: "https://example.com" } }).answer;
    expect(answered.status).toBe(403);
    expect(staged()).toEqual([]);
  });

  it("refuses a photo over the limit from its stated length", async () => {
    mount({ maxBytes: PHOTO.length - 1 });
    const answered = await send(BODY, { headers: { "Content-Length": BODY.length } }).answer;
    expect(answered).toEqual({ status: 413, body: { ok: false, why: "tooLarge" } });
    expect(staged()).toEqual([]);
  });

  it("refuses a photo over the limit while it arrives, when no length was stated", async () => {
    mount({ maxBytes: PHOTO.length - 1 });
    const { request, answer } = send(BODY, { isOpen: true });
    expect(await answer).toEqual({ status: 413, body: { ok: false, why: "tooLarge" } });
    expect(staged()).toEqual([]);
    request.destroy();
  });

  it("takes a photo of exactly the limit", async () => {
    mount({ maxBytes: PHOTO.length });
    expect((await send(BODY).answer).status).toBe(200);
  });

  it.each([
    ["a grid picture of no size", BODY, "?thumb=x"],
    ["a grid picture over 512 KB", BODY, `?thumb=${512 * 1024 + 1}`],
    ["a body that ends in the grid picture", THUMB, "?thumb=5"],
  ])("refuses %s", async (_case, body, query) => {
    mount();
    expect(await send(body, { query }).answer).toEqual({
      status: 422,
      body: { ok: false, why: "badRequest" },
    });
    expect(staged()).toEqual([]);
  });

  it("refuses a photo the phone has no room for", async () => {
    mount({ freeBytes: () => 64 * 1024 * 1024 });
    const answered = await send(BODY, { headers: { "Content-Length": BODY.length } }).answer;
    expect(answered).toEqual({ status: 507, body: { ok: false, why: "noSpace" } });
    expect(staged()).toEqual([]);
  });

  it("a disk that fills up meanwhile leaves no half file", async () => {
    const full = Object.assign(new Error("ENOSPC: no space left on device"), { code: "ENOSPC" });
    const files = {
      ...fs,
      writeSync: () => {
        throw full;
      },
    };
    mount({ fs: files as never });
    expect(await send(BODY).answer).toEqual({ status: 507, body: { ok: false, why: "noSpace" } });
    expect(staged()).toEqual([]);
  });

  it("a caller that hangs up leaves no half file", async () => {
    mount();
    const { request, answer } = send(BODY, { isOpen: true });
    const failed = answer.catch(() => "hung up");
    await until(() => staged().length === 2);
    request.destroy();
    expect(await failed).toBe("hung up");
    await until(() => staged().length === 0);
  });

  it("a caller that stops sending is answered and leaves no half file", async () => {
    mount({ quietMs: 40 });
    const { request, answer } = send(BODY, { isOpen: true });
    expect((await answer).body).toEqual({ ok: false, why: "writeFailed" });
    expect(staged()).toEqual([]);
    request.destroy();
  });

  it("deletes at the start what an earlier run left, and not what the phone's picker staged", () => {
    fs.mkdirSync(stagingFolder, { recursive: true });
    for (const name of ["upload-old.bin", "upload-old-thumb.jpg", "picked.heic"]) {
      fs.writeFileSync(path.join(stagingFolder, name), "x");
    }
    mount();
    expect(staged()).toEqual(["picked.heic"]);
  });
});
