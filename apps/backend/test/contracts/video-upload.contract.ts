/**
 * The video upload route: what a caller gets back over a real connection, and what is left when it
 * hangs up. Written once and run against Node http (vitest) and the real loopback server (Bare).
 *
 * Portable on purpose: no test-runner or Node built-in imports, so esbuild can bundle
 * it for Bare. A runtime supplies a {@link VideoUploadWorld} and a `Check`.
 */
import type { PhotoStore } from "../../src/photo-store.ts";
import type { Files, Paths } from "../../src/ports/files.ts";
import { PhotoError } from "../../src/photo-error.ts";
import {
  VIDEO_UPLOAD_ROUTE,
  registerVideoUploadRoute,
  type VideoUploadDeps,
} from "../../src/video/video-upload-route.ts";
import type { Check } from "../p2p-scenarios.ts";

export interface PostOptions {
  body: Uint8Array;
  headers?: Record<string, string>;
  /** Sends only this many bytes, and then waits for the answer or for `hangUp`. */
  stopAfter?: number;
  /** Drops the connection when it resolves. */
  hangUp?: Promise<unknown>;
  /** Names no length, and goes on with this many zeros after the body. Ends when the server closes. */
  zerosAfter?: number;
}

export interface PostAnswer {
  /** 0 when the caller hung up before the answer. */
  status: number;
  text: string;
  /** Of `zerosAfter`, those sent before the connection closed. */
  zerosSent?: number;
}

/** The part of a request that both runtimes have. */
interface Sending {
  write(data: Uint8Array): boolean;
  end(): unknown;
  once(event: "drain", listener: () => void): unknown;
}

const ZEROS = new Uint8Array(64 * 1024);

/** Sends zeros as fast as the server takes them, and tells how many it took so far. */
export function sendZeros(request: Sending, count: number): () => number {
  let sent = 0;
  function sendMore() {
    while (sent < count) {
      sent += ZEROS.length;
      if (!request.write(ZEROS)) {
        request.once("drain", sendMore);
        return;
      }
    }
    request.end();
  }
  sendMore();
  return () => sent;
}

export interface VideoUploadWorld {
  fs: Files;
  path: Paths;
  /** A fresh, empty directory that exists, in a folder `store` may import from. */
  dir: string;
  server: VideoUploadDeps["server"];
  /** On, with videos switched on and no album yet. */
  store: PhotoStore;
  mp4: Uint8Array;
  post: (url: string, options: PostOptions) => Promise<PostAnswer>;
}

export interface VideoUploadCase {
  name: string;
  run: (world: VideoUploadWorld, t: Check) => Promise<void>;
}

const POSTER = new Uint8Array(400).fill(0x61);
POSTER.set([0xff, 0xd8, 0xff]);

interface Upload extends Omit<PostOptions, "body"> {
  mp4?: Uint8Array;
  poster?: Uint8Array;
  query?: Record<string, string>;
}

interface OpenOptions extends Pick<VideoUploadDeps, "quietMs" | "videoBytes"> {
  /** Stands in for the store's. */
  addVideo?: PhotoStore["addVideo"];
}

/** Registers the route on an album of its own. */
async function open(world: VideoUploadWorld, options: OpenOptions = {}) {
  const { addVideo, quietMs, videoBytes } = options;
  const { fs, path, dir, server, store } = world;
  const [failure] = await store.createFolder("Trip");
  if (failure) throw failure;
  let count = 0;
  registerVideoUploadRoute({
    fs,
    path,
    server,
    uploadsDir: dir,
    quietMs,
    videoBytes,
    newId: () => String((count += 1)),
    store: {
      addVideo: addVideo ?? ((request) => store.addVideo(request)),
      findVideoRefusal: (claim, options) => store.findVideoRefusal(claim, options),
      remove: (id, folderId) => store.remove(id, folderId),
      runVideoJob: store.runVideoJob,
    },
  });
  return async (upload: Upload = {}) => {
    const { mp4 = world.mp4, poster = POSTER, query, ...options } = upload;
    const body = new Uint8Array(poster.length + mp4.length);
    body.set(poster);
    body.set(mp4, poster.length);
    const described = {
      poster: String(poster.length),
      quality: "default",
      name: "Beach.mov",
      sha256: "ab".repeat(32),
      size: "9000000",
      ...query,
    };
    const search = Object.entries(described).map(
      ([key, value]) => `${key}=${encodeURIComponent(value)}`,
    );
    const answer = await world.post(`${VIDEO_UPLOAD_ROUTE}?${search.join("&")}`, {
      body,
      ...options,
    });
    // The loopback server refuses another site by itself, in plain text.
    const { code, id } = answer.text.startsWith("{") ? JSON.parse(answer.text) : {};
    return { status: answer.status, code, id, zerosSent: answer.zerosSent };
  };
}

/** Waits until the store lists `count` photos and no received file is left. */
async function settled(world: VideoUploadWorld, count: number): Promise<[number, string[]]> {
  const deadline = Date.now() + 5_000;
  for (;;) {
    const listed = (await world.store.list()).length;
    const files: string[] = world.fs.readdirSync(world.dir).map(String);
    const isSettled = listed === count && files.length === 0;
    if (isSettled || Date.now() > deadline) {
      return [listed, files];
    }
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
}

function gate() {
  let resolve = () => {};
  const promise = new Promise<void>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

export const cases: VideoUploadCase[] = [
  {
    name: "V1 an upload is added and listed, and nothing received is kept",
    async run(world, t) {
      world.fs.mkdirSync(world.path.join(world.dir, "video-killed"), { recursive: true });
      const upload = await open(world);
      t.eq(world.fs.readdirSync(world.dir).length, 0, "a killed app's upload is deleted at start");
      const answer = await upload();
      t.eq([answer.status, answer.code], [200, undefined], "the answer");
      const [photo] = await world.store.list();
      t.eq([photo?.id, photo?.size], [answer.id, world.mp4.length], "the listed video");
      t.eq(photo?.name, "Beach.mov", "its name");
      t.eq(await settled(world, 1), [1, []], "what is left");
    },
  },
  {
    name: "V2 a refused upload gets its status and code, also before its body was read",
    async run(world, t) {
      const upload = await open(world);
      const refused = async (options: Upload) => {
        const { status, code } = await upload(options);
        return [status, code];
      };
      const { mp4 } = world;
      t.eq(
        await refused({ query: { size: String(mp4.length - 1) } }),
        [422, PhotoError.VIDEO_LARGER_THAN_SOURCE],
        "larger than the picked file",
      );
      t.eq(
        await refused({ query: { size: "many" } }),
        [422, PhotoError.VIDEO_BAD_REQUEST],
        "a size that is no number",
      );
      t.eq(
        await refused({ query: { poster: "0" } }),
        [422, PhotoError.VIDEO_BAD_POSTER],
        "no poster",
      );
      const largePoster = new Uint8Array(512 * 1024 + 1);
      largePoster.set(POSTER);
      t.eq(
        await refused({ poster: largePoster }),
        [422, PhotoError.VIDEO_BAD_POSTER],
        "a poster every phone would wait for",
      );
      t.eq(
        await refused({ query: { poster: String(POSTER.length + 1) } }),
        [422, PhotoError.UNSUPPORTED_FORMAT],
        "a poster size that takes a byte of the video",
      );
      t.eq(
        await refused({ query: { poster: String(POSTER.length + mp4.length + 1) } }),
        [422, PhotoError.UNSUPPORTED_FORMAT],
        "a poster size larger than the body",
      );
      t.eq(
        await refused({ headers: { "content-length": "260000000" }, stopAfter: 1_000 }),
        [413, PhotoError.VIDEO_TOO_BIG],
        "a body over the limit, before it is sent",
      );
      t.eq(
        await refused({ headers: { origin: "https://example.com" } }),
        [403, undefined],
        "another site",
      );
      t.eq(await settled(world, 0), [0, []], "what is left");

      t.eq((await upload()).status, 200, "a good one after them");
      t.eq(
        await refused({ mp4: new Uint8Array(3_000_000) }),
        [409, PhotoError.VIDEO_DUPLICATE],
        "the same picked file again, with a long body nobody reads",
      );
      t.eq(await settled(world, 1), [1, []], "what is left at the end");
    },
  },
  {
    name: "V3 hanging up midway leaves nothing, and the next upload works",
    async run(world, t) {
      const upload = await open(world);
      const pause = new Promise((resolve) => setTimeout(resolve, 200));
      const cut = await upload({ stopAfter: 9_000, hangUp: pause });
      t.eq(cut.status, 0, "no answer");
      t.eq(await settled(world, 0), [0, []], "what is left");
      t.eq((await upload()).status, 200, "the same video again");
    },
  },
  {
    name: "V4 hanging up after the last byte leaves nothing, before and after the video landed",
    async run(world, t) {
      const { store } = world;
      let hangUp = gate();
      let isAfter = false;
      let isAdded = false;
      const addVideo: PhotoStore["addVideo"] = async (request) => {
        if (isAfter) {
          const added = await store.addVideo(request);
          isAdded = added[0] === null;
          hangUp.resolve();
          await new Promise((resolve) => setTimeout(resolve, 300));
          return added;
        }
        hangUp.resolve();
        await new Promise((resolve) => setTimeout(resolve, 300));
        return store.addVideo(request);
      };
      const upload = await open(world, { addVideo });
      t.eq((await upload({ hangUp: hangUp.promise })).status, 0, "no answer before");
      t.eq(await settled(world, 0), [0, []], "what is left");
      hangUp = gate();
      isAfter = true;
      t.eq((await upload({ hangUp: hangUp.promise })).status, 0, "no answer after");
      t.ok(isAdded, "the video had landed");
      t.eq(await settled(world, 0), [0, []], "what is left after it landed");
    },
  },
  {
    name: "V5 two uploads at once are both added; of the same picked file only one",
    async run(world, t) {
      const upload = await open(world);
      const two = await Promise.all([
        upload({ query: { sha256: "01".repeat(32) } }),
        upload({ query: { sha256: "02".repeat(32) } }),
      ]);
      t.eq(
        two.map((answer) => answer.status),
        [200, 200],
        "two different ones",
      );
      const same = await Promise.all([upload(), upload()]);
      t.eq(
        same.map((answer) => answer.status).toSorted((a, b) => a - b),
        [200, 409],
        "the same one twice",
      );
      t.eq(await settled(world, 3), [3, []], "what is left");
    },
  },
  {
    name: "V6 a cancel by name ends an upload whose caller stopped sending",
    async run(world, t) {
      const upload = await open(world);
      const cut = upload({ query: { job: "stalled" }, stopAfter: 9_000 });
      const deadline = Date.now() + 5_000;
      while (world.fs.readdirSync(world.dir).length === 0 && Date.now() < deadline) {
        await new Promise((resolve) => setTimeout(resolve, 20));
      }
      t.eq(await world.store.cancelAddVideo("stalled"), true, "stopped");
      t.eq((await cut).status, 409, "the answer");
      t.eq(await settled(world, 0), [0, []], "what is left");
      t.eq((await upload({ query: { job: "stalled" } })).status, 200, "the same video again");
      t.eq(await world.store.cancelAddVideo("stalled"), true, "removed after it landed");
      t.eq(await settled(world, 0), [0, []], "what is left after it landed");
    },
  },
  {
    name: "V7 an upload that stops sending is ended though nobody cancels it",
    async run(world, t) {
      const upload = await open(world, { quietMs: 400 });
      const stopped = await upload({ stopAfter: 9_000 });
      t.eq([stopped.status, stopped.code], [500, PhotoError.VIDEO_FAILED], "the answer");
      t.eq(await settled(world, 0), [0, []], "what is left");
      t.eq((await upload()).status, 200, "the same video again");
    },
  },
  {
    name: "V8 an upload that names no length is refused and cut off at the limit",
    async run(world, t) {
      const upload = await open(world, { videoBytes: world.mp4.length });
      const zerosAfter = 200_000_000;
      const cut = await upload({ zerosAfter });
      t.eq([cut.status, cut.code], [413, PhotoError.VIDEO_TOO_BIG], "the answer");
      t.ok((cut.zerosSent ?? zerosAfter) < zerosAfter, "cut off before its end");
      t.eq(await settled(world, 0), [0, []], "what is left");
      t.eq((await upload()).status, 200, "one of exactly the limit");
    },
  },
];
