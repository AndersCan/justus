import { EventEmitter } from "node:events";
import { afterEach, beforeEach, expect, test, vi } from "vite-plus/test";
import { type BlockPeer, createSentLog } from "./hyper-drive-store-peers.ts";

const SPAN = { from: 0, to: 10 };
const EVER = Number.MAX_SAFE_INTEGER;

beforeEach(() => void vi.useFakeTimers());
afterEach(() => void vi.useRealTimers());

function peer(): BlockPeer {
  return {
    stream: { destroy() {} },
    remotePublicKey: new Uint8Array(32),
    remoteSynced: true,
    remoteContiguousLength: 0,
    remoteBitfield: { get: () => false },
    wireWant: { send: () => true },
    stats: { wireBitfield: { rx: 0 } },
  };
}

test("a connection that was sent a block is forgotten after a minute, also when nothing more is sent", () => {
  const core = new EventEmitter();
  const sent = createSentLog();
  sent.watch(core);
  const [ben, cy] = [peer(), peer()];
  core.emit("upload", 1, 65_536, ben);
  vi.advanceTimersByTime(30_000);
  core.emit("upload", 2, 65_536, cy);
  expect(sent.receivers(SPAN, EVER)).toEqual(new Set([ben, cy]));
  expect(sent.receivers(SPAN, 10_000)).toEqual(new Set([cy]));

  vi.advanceTimersByTime(30_000);
  expect(sent.receivers(SPAN, EVER)).toEqual(new Set([cy]));
  vi.advanceTimersByTime(30_000);
  expect(sent.receivers(SPAN, EVER)).toEqual(new Set());
  expect(vi.getTimerCount()).toBe(0);
});

test("a clock that is set back does not keep connections", () => {
  const core = new EventEmitter();
  const sent = createSentLog();
  sent.watch(core);
  core.emit("upload", 1, 65_536, peer());
  vi.setSystemTime(Date.now() - 24 * 60 * 60 * 1000);
  vi.advanceTimersByTime(20_000);
  expect(sent.receivers(SPAN, EVER)).toEqual(new Set());
});
