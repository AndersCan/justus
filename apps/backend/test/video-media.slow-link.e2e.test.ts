import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vite-plus/test";
import Corestore from "corestore";
import Hyperdrive from "hyperdrive";
import { hasFile, openRange } from "../src/adapters/drive-range.ts";
import { openDriveWriter } from "../src/adapters/drive-writer.ts";
import { createVideoMedia } from "../src/video/video-media.ts";
import type { VideoSource } from "../src/video/video-viewer.ts";
import { same, videoBytes } from "./contracts/video-media.contract.ts";
import { nodeRouteServer, type NodeRouteServer } from "./node-video-client.ts";
import { slowLink, type SlowLink } from "./slow-link.ts";
import { eventually } from "./p2p-scenarios.ts";

type ReadRange = Parameters<VideoSource["readRange"]>[0];

const MB = 1024 * 1024;
const BLOCK = 64 * 1024;
const PATH = "/photos/clip.mp4";
const ROUTE = "/photos/album/clip";
/** Enough for a player to show the first frame: the index of a minute of video, and a keyframe. */
const FIRST_FRAME = 256 * 1024;

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));
const undo: (() => unknown)[] = [];
afterEach(async () => {
  for (const step of undo.splice(0).reverse()) await step();
});

function newStore(): any {
  const dir = mkdtempSync(join(tmpdir(), "justus-slow-"));
  const store: any = new Corestore(dir);
  undo.push(async () => {
    await store.close();
    rmSync(dir, { recursive: true, force: true });
  });
  return store;
}

type Setup = {
  server: NodeRouteServer;
  data: Uint8Array;
  link: SlowLink;
  connect(): SlowLink;
  /** The number of each block that arrived, in order. */
  arrived: number[];
  /** When the owner's phone sent each block, in order. */
  sentAt: number[];
  isWhole(): Promise<boolean>;
  whole(): number;
};

async function setup(options: { size: number; mbit: number }): Promise<Setup> {
  const owner = newStore();
  const viewer = newStore();
  const own: any = new Hyperdrive(owner.session());
  await own.ready();
  const data = videoBytes(options.size);
  const writer = openDriveWriter(own, { path: PATH, metadata: {} });
  for (let at = 0; at < data.length; at += BLOCK) await writer.write(data.subarray(at, at + BLOCK));
  await writer.end();
  const sentAt: number[] = [];
  const ownBlobs = await own.getBlobs();
  ownBlobs.core.on("upload", () => sentAt.push(performance.now()));
  const connect = () => {
    const link = slowLink(owner, viewer, { mbit: options.mbit, delayMs: 40 });
    undo.push(link.cut);
    return link;
  };
  const copy: any = new Hyperdrive(viewer.session(), own.key);
  await copy.ready();
  const link = connect();
  await eventually(
    async () => {
      await copy.update();
      return copy.core.length;
    },
    (length) => length === own.core.length,
    "the file index",
  );
  await copy.entry(PATH);
  const arrived: number[] = [];
  const blobs = await copy.getBlobs();
  blobs.core.on("download", (index: number) => arrived.push(index));
  const server = await nodeRouteServer();
  undo.push(server.close);
  const media = createVideoMedia(server);
  undo.push(() => media.drop(ROUTE));
  let whole = 0;
  const isWhole = () => hasFile(copy, PATH);
  media.serve(ROUTE, {
    readRange: (range: ReadRange) => openRange(copy, PATH, range),
    whyNotSend: () => Promise.resolve(undefined),
    isWhole,
    onWhole: () => void whole++,
  });
  return { server, data, link, connect, arrived, sentAt, isWhole, whole: () => whole };
}

/** How long until `leaveAfter` bytes from `range` are here. */
async function timeTo(server: NodeRouteServer, request: { range: string; leaveAfter: number }) {
  const started = performance.now();
  const answer = await server.get(ROUTE, request);
  expect(answer.status).toBe(206);
  return Math.round(performance.now() - started);
}

describe("a video over a slow connection", { timeout: 60_000 }, () => {
  for (const { mbit, targetMs } of [
    { mbit: 10, targetMs: 2_000 },
    { mbit: 3, targetMs: 4_000 },
  ]) {
    it(`starts and jumps in time at ${mbit} Mbit/s`, async () => {
      const { server } = await setup({ size: 20 * MB, mbit });
      const firstByte = await timeTo(server, { range: "bytes=0-", leaveAfter: 1 });
      const firstFrame = await timeTo(server, { range: "bytes=0-", leaveAfter: FIRST_FRAME });
      // Playing now, so the rest is being fetched when the viewer jumps.
      await timeTo(server, { range: `bytes=${FIRST_FRAME}-`, leaveAfter: MB / 2 });
      const jump = await timeTo(server, { range: `bytes=${14 * MB}-`, leaveAfter: FIRST_FRAME });
      console.log(
        `${mbit} Mbit/s: first byte ${firstByte} ms, then 256 kB ${firstFrame} ms, jump ${jump} ms`,
      );
      expect(firstByte + firstFrame).toBeLessThan(2 * targetMs);
      expect(jump).toBeLessThan(2 * targetMs);
    });
  }

  it("fetches nothing twice when the connection drops midway", async () => {
    const size = 12 * MB;
    const { server, data, arrived, link, connect, isWhole, whole } = await setup({
      size,
      mbit: 40,
    });
    setTimeout(link.cut, 1_000);
    // The route waits longer for the next bytes than this test does.
    const cut = await server.get(ROUTE, { range: "bytes=0-" });
    expect(cut.end).toBe("cut");
    expect(cut.body.length).toBeLessThan(size);
    expect([await isWhole(), whole()]).toEqual([false, 0]);
    const before = arrived.length;
    connect();
    const rest = await server.get(ROUTE, { range: `bytes=${cut.body.length}-` });
    expect(same(rest.body, data.subarray(cut.body.length))).toBe(true);
    await eventually(
      async () => whole(),
      (times) => times === 1,
      "held",
    );
    const blocks = Array.from({ length: size / BLOCK }, (_, block) => block);
    console.log(
      `cut at ${cut.body.length} of ${size}: ${before} blocks before, ${arrived.length - before} after`,
    );
    expect(arrived.toSorted((a, b) => a - b)).toEqual(blocks);
  });

  it("stops fetching when the viewer closes", async () => {
    const { server, sentAt, isWhole } = await setup({ size: 20 * MB, mbit: 10 });
    await server.get(ROUTE, { range: "bytes=0-", leaveAfter: MB / 2 });
    const left = performance.now();
    await sleep(8_000);
    const waited = sentAt.map((at) => at - left);
    const after = waited.filter((ms) => ms > 0);
    const last = after.at(-1) ?? 0;
    console.log(`${after.length} blocks sent after leaving, the last at ${Math.round(last)} ms`);
    /**
     * It goes on for 5 s, since a seek also leaves and comes back. How many blocks fit in that
     * depends on the machine, so each second is only checked for some.
     */
    for (const second of [0, 1, 2, 3]) {
      expect(after.filter((ms) => Math.floor(ms / 1_000) === second)).not.toEqual([]);
    }
    expect(last).toBeLessThan(6_500);
    expect(await isWhole()).toBe(false);
  });

  it("holds little in memory for a player that does not read on", async () => {
    const { server, link } = await setup({ size: 20 * MB, mbit: 10 });
    const until = sleep(1_500);
    const look = server.get(ROUTE, { range: "bytes=0-65535", pause: { at: 1, until } });
    await look;
    const before = link.carried();
    await sleep(1_000);
    expect(link.carried() - before).toBeLessThan(64 * 1024);
  });
});
