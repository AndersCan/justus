import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vite-plus/test";
import { createHyperDriveStore, type HyperDriveStore } from "../src/adapters/hyper-drive-store.ts";
import type { Drive } from "../src/ports/drive-store.ts";
import { createVideoMedia } from "../src/video/video-media.ts";
import { same, videoBytes, writeVideo } from "./contracts/video-media.contract.ts";
import { nodeRouteServer, type NodeRouteServer } from "./node-video-client.ts";
import { slowLink, type SlowLink } from "./slow-link.ts";
import { eventually } from "./p2p-scenarios.ts";

const MB = 1024 * 1024;
const PATH = "/photos/clip.mp4";
const ROUTE = "/photos/album/clip";
/** Enough for a player to show the first frame: the index of a minute of video, and a keyframe. */
const FIRST_FRAME = 256 * 1024;

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const undo: (() => unknown)[] = [];
afterEach(async () => {
  for (const step of undo.splice(0).reverse()) await step();
});

async function newStore(): Promise<HyperDriveStore> {
  const dir = mkdtempSync(join(tmpdir(), "justus-slow-"));
  const store = createHyperDriveStore(dir);
  await store.ready();
  undo.push(async () => {
    await store.close();
    rmSync(dir, { recursive: true, force: true });
  });
  return store;
}

type Setup = {
  server: NodeRouteServer;
  data: Uint8Array;
  copy: Drive;
  link: SlowLink;
  connect(): SlowLink;
  whole(): number;
};

async function setup(options: { size: number; mbit: number }): Promise<Setup> {
  const owner = await newStore();
  const viewer = await newStore();
  const own = await owner.openOwn("folder/video");
  const data = videoBytes(options.size);
  await writeVideo(own, { path: PATH, data });
  const connect = () => {
    const link = slowLink(owner, viewer, { mbit: options.mbit, delayMs: 40 });
    undo.push(link.cut);
    return link;
  };
  const [error, copy] = await viewer.open(own.key, { timeoutMs: 5_000 });
  if (error) throw error;
  const link = connect();
  await eventually(
    async () => {
      await copy.update();
      return copy.stats().length;
    },
    (length) => length === own.stats().length,
    "the file index",
  );
  await copy.fetchIndex({ timeoutMs: 5_000 });
  const server = await nodeRouteServer();
  undo.push(server.close);
  const media = createVideoMedia(server);
  undo.push(() => media.drop(ROUTE));
  let whole = 0;
  media.serve(ROUTE, {
    readRange: (range) => copy.readRange(PATH, range),
    isWhole: () => copy.has(PATH),
    onWhole: () => void whole++,
  });
  return { server, data, copy, link, connect, whole: () => whole };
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
      console.log(`${mbit} Mbit/s: first byte ${firstByte} ms, then 256 kB ${firstFrame} ms, jump ${jump} ms`);
      expect(firstByte + firstFrame).toBeLessThan(2 * targetMs);
      expect(jump).toBeLessThan(2 * targetMs);
    });
  }

  it("fetches nothing twice when the connection drops midway", async () => {
    const size = 12 * MB;
    const { server, data, copy, link, connect, whole } = await setup({ size, mbit: 40 });
    const before = link.carried();
    setTimeout(link.cut, 1_000);
    // The route waits longer for the next bytes than this test does.
    const cut = await server.get(ROUTE, { range: "bytes=0-" });
    expect(cut.end).toBe("cut");
    expect(cut.body.length).toBeLessThan(size);
    expect([await copy.has(PATH), whole()]).toEqual([false, 0]);
    const second = connect();
    const rest = await server.get(ROUTE, { range: `bytes=${cut.body.length}-` });
    expect(same(rest.body, data.subarray(cut.body.length))).toBe(true);
    await eventually(
      async () => whole(),
      (times) => times === 1,
      "held",
    );
    const carried = link.carried() - before + second.carried();
    console.log(`cut at ${cut.body.length} of ${size}: ${carried} bytes carried`);
    // Encryption and proofs cost a little; a repeated block costs 65536.
    expect(carried).toBeLessThan(size * 1.03);
  });

  it("stops fetching when the viewer closes", async () => {
    const { server, copy, link } = await setup({ size: 20 * MB, mbit: 10 });
    await server.get(ROUTE, { range: "bytes=0-", leaveAfter: MB / 2 });
    const left = link.carried();
    await sleep(4_000);
    const open = link.carried();
    await sleep(2_500);
    const closed = link.carried();
    await sleep(1_500);
    expect(open - left).toBeGreaterThan(3 * MB);
    expect(link.carried() - closed).toBeLessThan(64 * 1024);
    expect(await copy.has(PATH)).toBe(false);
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
