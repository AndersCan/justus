/**
 * Memory a large file costs under Bare, one step per process, since the peak only means something
 * in a fresh one. Started by `scripts/test-memory.ts` as
 * `bare <bundle> dir=<scratch> step=<name> mb=<size> [clip=<mp4>]`.
 * Linux only: the peak comes from /proc.
 */
import fs from "bare-fs";
import crypto from "bare-crypto";
import http from "bare-http1";
import path from "bare-path";
import { createLoopbackServer } from "@ekrooh/bare/runtime";
import { createHyperDriveStore } from "../../src/adapters/hyper-drive-store.ts";
import { copyEarlierAdmin, copyOwnEntries } from "../../src/albums/move.ts";
import { holdPhotos } from "../../src/albums/handover.ts";
import { copyAlbumEntries } from "../../src/rotate-album.ts";
import type { Drive } from "../../src/ports/drive-store.ts";
import {
  registerVideoUploadRoute,
  VIDEO_UPLOAD_ROUTE,
} from "../../src/video/video-upload-route.ts";
import { bareNet } from "./net.ts";

declare const Bare: { argv: string[]; exit(code?: number): never };

const MB = 1024 * 1024;
const PATH = "/photos/clip.mp4";

function arg(name: string): string {
  const found = Bare.argv.find((a) => a.startsWith(`${name}=`));
  if (!found) throw new Error(`missing ${name}=`);
  return found.slice(name.length + 1);
}

function statusMb(field: "VmRSS" | "VmHWM"): number {
  const text = fs.readFileSync("/proc/self/status", "utf8") as string;
  return Number(new RegExp(`${field}:\\s+(\\d+) kB`).exec(text)?.[1]) / 1024;
}

const dir = arg("dir");
const step = arg("step");
const fileMb = Number(arg("mb"));

function storeIn(name: string) {
  fs.mkdirSync(`${dir}/${name}`, { recursive: true });
  return createHyperDriveStore(`${dir}/${name}`);
}

async function writeFile(drive: Drive): Promise<void> {
  const writer = drive.writeStream(PATH, { metadata: { name: "clip.mp4" } });
  const piece = Buffer.alloc(MB);
  for (let i = 0; i < fileMb; i++) {
    crypto.randomFillSync(piece);
    await writer.write(piece);
  }
  await writer.end();
}

/** A phone with an album, as the app makes it. */
async function phone() {
  const net = await bareNet(`${dir}/${step}`);
  const { store, storageDir } = await net.peer("adder", undefined, { videoSwitch: "on" });
  const [failure] = await store.createFolder("Trip");
  if (failure) throw failure;
  const uploadsDir = path.join(storageDir, "cache", "uploads");
  fs.mkdirSync(uploadsDir, { recursive: true });
  return { store, uploadsDir };
}

const POSTER = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff]), Buffer.alloc(400)]);

/** Sends the poster and the clip, reading the clip as the connection takes it. */
function upload(port: number): Promise<{ status: number; text: string }> {
  const clip = arg("clip");
  const size = fs.statSync(clip).size;
  const query = `poster=${POSTER.length}&quality=high&name=Beach.mp4&sha256=${"ab".repeat(32)}&size=${size}`;
  return new Promise((resolve, reject) => {
    const request = http.request(
      {
        host: "127.0.0.1",
        port,
        path: `${VIDEO_UPLOAD_ROUTE}?${query}`,
        method: "POST",
        headers: { "content-length": String(POSTER.length + size) },
        agent: false,
      },
      (response) => {
        let text = "";
        response.on("data", (chunk: unknown) => (text += String(chunk)));
        response.on("end", () => resolve({ status: response.statusCode ?? 0, text }));
      },
    );
    request.on("error", reject);
    request.write(POSTER);
    fs.createReadStream(clip).pipe(request);
  });
}

const albumKey = Buffer.alloc(32, 1);
const newKey = Buffer.alloc(32, 2);

/** Each step gives the work to measure, everything it needs already open. */
const steps: Record<string, () => Promise<() => Promise<unknown>>> = {
  async write() {
    const drive = await storeIn("a").openOwn("folder/old", { albumKey });
    return () => writeFile(drive);
  },
  /** A phone app: the host made the file, the backend checks it and stores it. */
  async add() {
    const { store, uploadsDir } = await phone();
    const video = path.join(uploadsDir, "clip.mp4");
    const poster = path.join(uploadsDir, "poster.jpg");
    fs.copyFileSync(arg("clip"), video);
    fs.writeFileSync(poster, POSTER);
    const source = { name: "Beach.mp4", sha256: "ab".repeat(32), size: fs.statSync(video).size };
    return async () => {
      const [error] = await store.addVideo({ path: video, poster, quality: "high", source });
      if (error) throw new Error(error.message);
    };
  },
  /** The desktop and browser: the page uploads the file. The sending side is in this process too. */
  async upload() {
    const { store, uploadsDir } = await phone();
    const server = createLoopbackServer({ auth: false, port: 0 });
    const { port } = await server.credentials();
    registerVideoUploadRoute({ fs, path, server, uploadsDir, newId: () => "clip", store });
    return async () => {
      const answer = await upload(port);
      if (answer.status !== 200) throw new Error(`${answer.status} ${answer.text}`);
    };
  },
  async remove() {
    const store = storeIn("a");
    const from = await store.openOwn("folder/old", { albumKey });
    const to = await store.openOwn("folder/new", { albumKey: newKey });
    return () => copyAlbumEntries(from, to);
  },
  async follow() {
    const store = storeIn("a");
    const from = await store.openOwn("folder/old", { albumKey });
    const to = await store.openOwn("folder/followed", { albumKey: newKey });
    return () => copyOwnEntries(from, to, new Set());
  },
  async earlierAdmin() {
    const store = storeIn("a");
    const from = await store.openOwn("folder/old", { albumKey });
    const to = await store.openOwn("folder/copy", { albumKey: newKey });
    return () => copyEarlierAdmin(from, to, new Set());
  },
  /** Both phones run in this process, so the number covers sending and receiving. */
  async handover() {
    const sender = storeIn("a");
    const own = await sender.openOwn("folder/old", { albumKey });
    const receiver = storeIn("b");
    const [error, copy] = await receiver.open(own.key, { timeoutMs: 5_000, albumKey });
    if (error) throw error;
    const out = sender.replicate(true) as any;
    out.pipe(receiver.replicate(false)).pipe(out);
    while (copy.version() < own.version()) {
      await copy.update();
      // An update with no peer yet resolves at once: give the connection a turn.
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
    return async () => {
      const [failed] = await holdPhotos(copy, { hash: (text) => text, timeoutMs: 30_000 });
      if (failed) throw new Error(failed.message);
      if (!(await copy.has(PATH))) throw new Error("the file is not here");
    };
  },
};

const work = await steps[step]!();
fs.writeFileSync("/proc/self/clear_refs", "5");
const before = statusMb("VmRSS");
const started = Date.now();
await work();
console.log(
  JSON.stringify({
    step,
    before: Math.round(before),
    peak: Math.round(statusMb("VmHWM")),
    added: Math.round(statusMb("VmHWM") - before),
    ms: Date.now() - started,
  }),
);
Bare.exit(0);
