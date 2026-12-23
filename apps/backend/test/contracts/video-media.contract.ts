/**
 * The video route against two real phones: what each kind of range request answers, which
 * blocks it fetches from the other phone, and what happens when that phone goes away.
 * Written once and run against Node http (vitest) and the real loopback server (Bare).
 *
 * Portable on purpose: no test-runner or Node built-in imports, so esbuild can bundle it for Bare.
 */
import type { LoopbackServer } from "@ekrooh/bare/runtime";
import type { Drive } from "../../src/ports/drive-store.ts";
import { createVideoMedia, type VideoMedia } from "../../src/video/video-media.ts";
import type { VideoSource } from "../../src/video/video-viewer.ts";
import { eventually, type Check } from "../p2p-scenarios.ts";
import type { DriveNode, DriveWorld } from "./drive-store.contract.ts";

export type VideoAnswer = {
  status: number;
  headers: Record<string, string | undefined>;
  body: Uint8Array;
  /** "whole": the answer ended. "cut": the server closed the connection before that. "left": this client did. */
  end: "whole" | "cut" | "left";
};

export type VideoRequest = {
  range?: string;
  /** Closes the connection once this many bytes of the body are here. */
  leaveAfter?: number;
  /** Stops reading at `at` bytes, keeping the connection, until `until` resolves. `onPaused` runs when it stops. */
  pause?: { at: number; until: Promise<void>; onPaused?: () => void };
};

export type VideoMediaWorld = {
  drives: DriveWorld;
  server: Pick<LoopbackServer, "registerRoute">;
  get(route: string, request?: VideoRequest): Promise<VideoAnswer>;
};

export type VideoMediaCase = {
  name: string;
  run(world: VideoMediaWorld, t: Check): Promise<void>;
};

type ReadRange = Parameters<VideoSource["readRange"]>[0];

const BLOCK = 64 * 1024;
const MB = 1024 * 1024;
const PATH = "/photos/clip.mp4";
const WAITS = { firstPieceMs: 1_500, nextPieceMs: 1_500, closedAfterMs: 400 };

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/** Bytes that differ from block to block and within one. */
export function videoBytes(size: number): Uint8Array {
  const bytes = new Uint8Array(size);
  for (let i = 0; i < size; i++) bytes[i] = (i * 31 + Math.floor(i / BLOCK) * 7) & 0xff;
  return bytes;
}

export function same(a: Uint8Array, b: Uint8Array): boolean {
  return a.length === b.length && a.every((byte, i) => byte === b[i]);
}

export async function writeVideo(drive: Drive, options: { path: string; data: Uint8Array }) {
  const writer = drive.writeStream(options.path);
  for (let at = 0; at < options.data.length; at += BLOCK) {
    await writer.write(options.data.subarray(at, at + BLOCK));
  }
  await writer.end();
}

/** The numbers of the video's blocks that are on this device. The other phone must be away. */
export async function blocksHere(drive: Drive, options: { path: string; size: number }) {
  const here: number[] = [];
  for (let block = 0; block * BLOCK < options.size; block++) {
    const start = block * BLOCK;
    const read = await drive.readRange(options.path, { start, end: start, timeoutMs: 20 });
    if (read.kind !== "open") continue;
    read.stream.destroy();
    here.push(block);
  }
  return here;
}

type Phones = {
  owner: DriveNode;
  viewer: DriveNode;
  copy: Drive;
  media: VideoMedia;
  route: string;
  data: Uint8Array;
  /** How often the route said that the whole video is here. */
  whole(): number;
};

let routes = 0;

/** Two connected phones, a video on the first one's drive, and the second one's route for it. */
async function phones(world: VideoMediaWorld, t: Check, size: number): Promise<Phones> {
  const owner = await world.drives.node();
  const viewer = await world.drives.node();
  await owner.connect();
  await viewer.connect();
  const albumKey = new Uint8Array(32).fill(7);
  const own = await owner.store.openOwn("folder/video", { albumKey });
  const data = videoBytes(size);
  await writeVideo(own, { path: PATH, data });
  const opened = await viewer.store.open(own.key, { timeoutMs: 5_000, albumKey });
  t.noErr(opened, "open the album drive");
  const copy = opened[1] as Drive;
  await eventually(
    async () => {
      await copy.update();
      const paths: string[] = [];
      for await (const entry of copy.list("/photos")) paths.push(entry.path);
      return paths;
    },
    (paths) => paths.includes(PATH),
    "the video is listed",
  );
  const media = createVideoMedia(world.server, WAITS);
  const route = `/photos/album/clip-${routes++}`;
  let whole = 0;
  media.serve(route, {
    readRange: (range: ReadRange) => copy.readRange(PATH, range),
    whyNotSend: () => Promise.resolve(undefined),
    isWhole: () => copy.has(PATH),
    onWhole: () => void whole++,
  });
  return { owner, viewer, copy, media, route, data, whole: () => whole };
}

function head(answer: VideoAnswer) {
  const { status, headers, body } = answer;
  return [status, headers["content-range"], headers["content-length"], body.length];
}

export const cases: VideoMediaCase[] = [
  {
    name: "V1 answers each form of range as a player expects",
    async run(world, t) {
      const size = 3 * BLOCK + 100;
      const { route, data, media } = await phones(world, t, size);
      const last = size - 1;
      const expected: [string | undefined, unknown[], [number, number]][] = [
        [undefined, [200, undefined, `${size}`, size], [0, size]],
        ["bytes=0-1", [206, `bytes 0-1/${size}`, "2", 2], [0, 2]],
        ["bytes=0-", [206, `bytes 0-${last}/${size}`, `${size}`, size], [0, size]],
        [
          `bytes=${BLOCK - 1}-${BLOCK}`,
          [206, `bytes ${BLOCK - 1}-${BLOCK}/${size}`, "2", 2],
          [BLOCK - 1, BLOCK + 1],
        ],
        ["bytes=-10", [206, `bytes ${size - 10}-${last}/${size}`, "10", 10], [size - 10, size]],
        [`bytes=-${size * 2}`, [206, `bytes 0-${last}/${size}`, `${size}`, size], [0, size]],
        [`bytes=${last}-999999999`, [206, `bytes ${last}-${last}/${size}`, "1", 1], [last, size]],
      ];
      for (const [range, answer, [from, to]] of expected) {
        const got = await world.get(route, { range });
        t.eq(head(got), answer, `${range}`);
        t.ok(same(got.body, data.subarray(from, to)), `the bytes of ${range}`);
        t.eq(
          [got.headers["accept-ranges"], got.headers["cache-control"], got.headers["content-type"]],
          ["bytes", "no-store", "video/mp4"],
          `headers of ${range}`,
        );
      }
      for (const range of [`bytes=${size}-`, "bytes=-0", "bytes=99999999999999999999999-"]) {
        const got = await world.get(route, { range });
        const { "content-range": have, "accept-ranges": unit } = got.headers;
        t.eq([got.status, have, unit], [416, `bytes */${size}`, "bytes"], range);
      }
      media.drop(route);
      t.eq((await world.get(route)).status, 404, "a video no longer served");
    },
  },
  {
    name: "V2 a jump to the middle fetches only the blocks asked for",
    async run(world, t) {
      const size = 24 * MB;
      const { owner, copy, route, data } = await phones(world, t, size);
      const middle = 12 * MB;
      const ten = await world.get(route, { range: `bytes=${middle + 10}-${middle + 19}` });
      t.ok(same(ten.body, data.subarray(middle + 10, middle + 20)), "ten bytes of the middle");
      // One piece: more would count as playing, which fetches the rest.
      const from = middle + BLOCK;
      const piece = await world.get(route, { range: `bytes=${from}-${from + BLOCK - 1}` });
      t.eq([piece.status, piece.body.length], [206, BLOCK], "one more block");
      await owner.disconnect();
      const block = middle / BLOCK;
      t.eq(await blocksHere(copy, { path: PATH, size }), [block, block + 1], "blocks here");
    },
  },
  {
    name: "V3 a look at the first bytes fetches one block; playing fetches the rest while open",
    async run(world, t) {
      const size = 16 * MB;
      const { owner, copy, route, whole } = await phones(world, t, size);
      await world.get(route, { range: "bytes=0-1" });
      await sleep(300);
      t.eq(await copy.has(PATH), false, "not fetched by a look");
      t.eq(await copy.bytesHere(PATH), BLOCK, "one block is here");
      let release = () => {};
      const until = new Promise<void>((resolve) => {
        release = resolve;
      });
      const playing = world.get(route, {
        range: `bytes=${8 * MB}-`,
        pause: { at: 2 * BLOCK, until },
      });
      await eventually(
        async () => whole(),
        (times) => times === 1,
        "the rest arrives while the player is paused",
      );
      t.eq(await copy.has(PATH), true, "every block is here when the video counts as held");
      await owner.disconnect();
      release();
      const played = await playing;
      t.eq([played.end, played.body.length], ["whole", 8 * MB], "plays on without the other phone");
      t.eq((await world.get(route)).body.length, size, "and plays again");
    },
  },
  {
    name: "V4 a phone that drops midway cuts the answer; the player goes on from the same byte",
    async run(world, t) {
      const size = 32 * MB;
      const { owner, copy, route, data, whole } = await phones(world, t, size);
      let release = () => {};
      const until = new Promise<void>((resolve) => {
        release = resolve;
      });
      const first = world.get(route, { range: "bytes=0-", pause: { at: BLOCK, until } });
      await eventually(
        async () => (await copy.readRange(PATH, { start: 0, end: 0, timeoutMs: 20 })).kind,
        (kind) => kind === "open",
        "the start is here",
      );
      await owner.disconnect();
      release();
      const cut = await first;
      if (cut.end === "cut") {
        t.eq([await copy.has(PATH), whole()], [false, 0], "a part is not held");
        t.ok(same(cut.body, data.subarray(0, cut.body.length)), "the bytes before the cut");
        const alone = await world.get(route, { range: `bytes=${size - 10}-` });
        t.eq(alone.status, 503, "nobody has the end");
      }
      await owner.connect();
      const rest = await world.get(route, { range: `bytes=${cut.body.length}-` });
      t.ok(same(rest.body, data.subarray(cut.body.length)), "the bytes after the cut");
      await eventually(
        async () => whole(),
        (times) => times === 1,
        "held once every block is here",
      );
    },
  },
  {
    name: "V5 nobody reachable answers 503 soon, and 206 for the bytes that are here",
    async run(world, t) {
      const { owner, route, data } = await phones(world, t, 4 * MB);
      await world.get(route, { range: "bytes=0-9" });
      await owner.disconnect();
      const started = Date.now();
      const away = await world.get(route, { range: `bytes=${2 * MB}-` });
      const waited = Date.now() - started;
      t.eq([away.status, away.headers["cache-control"]], [503, "no-store"], "nobody has it");
      t.ok(waited < 2 * WAITS.firstPieceMs + 500, `answered after ${waited} ms`);
      const here = await world.get(route, { range: "bytes=5-9" });
      t.ok(same(here.body, data.subarray(5, 10)), "bytes that are here");
    },
  },
  {
    name: "V6 a video that stops being served ends the open answer and the fetching",
    async run(world, t) {
      const { route, media, whole } = await phones(world, t, 32 * MB);
      let release = () => {};
      const until = new Promise<void>((resolve) => {
        release = resolve;
      });
      let playing: Promise<VideoAnswer> | undefined;
      // Dropped before the answer has started, the video would be a complete 404.
      await new Promise<void>((resolve) => {
        const pause = { at: BLOCK, until, onPaused: resolve };
        playing = world.get(route, { range: "bytes=0-", pause });
      });
      media.drop(route);
      release();
      t.eq((await playing)?.end, "cut", "the open answer");
      t.eq((await world.get(route)).status, 404, "the next one");
      t.eq(media.has(route), false, "no longer served");
      t.ok(whole() <= 1, "counted at most once");
    },
  },
];
