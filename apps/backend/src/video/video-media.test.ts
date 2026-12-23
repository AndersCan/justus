/** The video route over a drive made by the test, for moments two real phones cannot be stopped at. */
import { Readable } from "node:stream";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";
import type { RangeRead } from "../ports/drive-store.ts";
import { createVideoMedia } from "./video-media.ts";
import type { VideoSource } from "./video-viewer.ts";
import { nodeRouteServer, type NodeRouteServer } from "../../test/node-video-client.ts";
import { eventually } from "../../test/p2p-scenarios.ts";

const BLOCK = 64 * 1024;
const ROUTE = "/photos/album/clip";
const WAITS = { firstPieceMs: 500, nextPieceMs: 500, closedAfterMs: 200 };

let server: NodeRouteServer;
beforeEach(async () => {
  server = await nodeRouteServer();
});
afterEach(async () => {
  vi.restoreAllMocks();
  await server.close();
});

type FakeFile = VideoSource & { data: Uint8Array; whole: number };

function fileOf(data: Uint8Array): FakeFile {
  return {
    data,
    whole: 0,
    readRange(range): Promise<RangeRead> {
      const { start, end } = range;
      const size = this.data.length;
      if (start >= size) return Promise.resolve({ kind: "outside", size, metadata: {} });
      const last = Math.min(end, size - 1);
      const stream = Readable.from([this.data.subarray(start, last + 1)]) as never;
      return Promise.resolve({ kind: "open", size, metadata: {}, stream, start, end: last });
    },
    whyNotSend: () => Promise.resolve(undefined),
    isWhole: () => Promise.resolve(true),
    onWhole() {
      this.whole++;
    },
  };
}

describe("a video that changes while it plays", () => {
  it("cuts the answer when another file takes its place, and then serves the new one", async () => {
    const file = fileOf(new Uint8Array(200 * BLOCK).fill(1));
    createVideoMedia(server, WAITS).serve(ROUTE, file);
    let readOn = () => {};
    const until = new Promise<void>((resolve) => {
      readOn = resolve;
    });
    const playing = server.get(ROUTE, { pause: { at: BLOCK, until } });
    await new Promise((resolve) => setTimeout(resolve, 100));
    file.data = new Uint8Array(300 * BLOCK).fill(2);
    readOn();
    const { end, body } = await playing;
    expect([end, body.includes(2)]).toEqual(["cut", false]);
    const next = await server.get(ROUTE, { range: "bytes=0-1" });
    expect([next.status, next.headers["content-range"], [...next.body]]).toEqual([
      206,
      `bytes 0-1/${300 * BLOCK}`,
      [2, 2],
    ]);
  });
});

describe("a video its source does not send", () => {
  it("says when the phone has no space for it, and serves it once there is room", async () => {
    const file = fileOf(new Uint8Array(BLOCK));
    createVideoMedia(server, WAITS).serve(ROUTE, file);
    const statuses: number[] = [];
    for (const whyNot of ["noSpace", "tooLarge", undefined] as const) {
      file.whyNotSend = () => Promise.resolve(whyNot);
      statuses.push((await server.get(ROUTE)).status);
    }
    expect(statuses).toEqual([507, 503, 200]);
  });

  it("says so too when the space runs out while it plays", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const file = fileOf(new Uint8Array(4 * BLOCK));
    const readRange = file.readRange.bind(file);
    file.isWhole = () => Promise.resolve(false);
    createVideoMedia(server, WAITS).serve(ROUTE, file);
    file.readRange = (range) => {
      const isStored = range.start < BLOCK || range.start >= 4 * BLOCK;
      return isStored ? readRange(range) : Promise.reject(new Error("ENOSPC"));
    };
    file.whyNotSend = () => Promise.resolve(undefined);
    const before = await server.get(ROUTE, { range: "bytes=0-1" });
    file.whyNotSend = () => Promise.resolve("noSpace");
    const playing = await server.get(ROUTE);
    const after = await server.get(ROUTE, { range: "bytes=0-1" });
    expect([before.status, playing.end, after.status]).toEqual([206, "cut", 507]);
  });

  it("keeps the general answer when the bytes do not come and there is space", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const file = fileOf(new Uint8Array(4 * BLOCK));
    const readRange = file.readRange.bind(file);
    file.readRange = (range) =>
      range.start >= 4 * BLOCK ? readRange(range) : Promise.resolve({ kind: "timedOut" });
    createVideoMedia(server, WAITS).serve(ROUTE, file);
    const late = await server.get(ROUTE);
    // The viewer is still open, so only the failed read can tell.
    file.whyNotSend = () => Promise.resolve("noSpace");
    const full = await server.get(ROUTE);
    expect([late.status, full.status]).toEqual([503, 507]);
  });
});

describe("the log", () => {
  it("does not get the album's discovery key when the drive closes under a request", async () => {
    const lines: string[] = [];
    vi.spyOn(console, "error").mockImplementation((line: string) => void lines.push(line));
    const topic = "yry8zmd5g5ip1kaf3zgnpfe8ax4x8kapzpozxsqcdkaxn4dbs7ho";
    const file = fileOf(new Uint8Array(BLOCK));
    const closed = new Error(`SESSION_CLOSED: closed (discovery key: ${topic})`);
    file.readRange = () => Promise.reject(Object.assign(closed, { code: "SESSION_CLOSED" }));
    createVideoMedia(server, WAITS).serve(ROUTE, file);
    expect((await server.get(ROUTE)).status).toBe(503);
    expect(lines).toEqual(["[justus] could not send /photos/album/…: SESSION_CLOSED"]);
  });
});

describe("held", () => {
  it.each([1, BLOCK, BLOCK + 1, 3 * BLOCK])(
    "a video of %i bytes counts once all of it was fetched",
    async (size) => {
      const file = fileOf(new Uint8Array(size));
      let read = 0;
      const readRange = file.readRange.bind(file);
      file.readRange = async (range) => {
        const found = await readRange(range);
        if (found.kind === "open") read = Math.max(read, found.end + 1);
        return found;
      };
      file.isWhole = () => Promise.resolve(read === size);
      createVideoMedia(server, WAITS).serve(ROUTE, file);
      await server.get(ROUTE);
      await eventually(
        () => Promise.resolve(file.whole),
        (times) => times > 0,
        "held",
      );
      expect(file.whole).toBe(1);
    },
  );
});
