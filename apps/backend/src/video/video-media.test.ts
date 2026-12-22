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
    isWhole: () => Promise.resolve(true),
    onWhole() {
      this.whole++;
    },
  };
}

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
