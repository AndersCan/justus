import { describe, expect, test } from "vite-plus/test";
import {
  DRIVE_PATH_PUT_AWAY_ASKS,
  fitPutAwayAsks,
  readPutAwayAsks,
  writePutAwayAsks,
  type PutAwayAsks,
} from "../../src/membership/add-ask.ts";
import type { Drive } from "../../src/ports/drive-store.ts";

/** A drive holding files in memory, reading like the Hyperdrive adapter: undefined when missing or over `maxBytes`. */
function fakeDrive(files: Map<string, Buffer>, readOpts: unknown[] = []): Drive {
  const drive = {
    key: "",
    discoveryKey: "",
    async readSmall(path: string, maxBytes: number, opts?: unknown) {
      readOpts.push(opts);
      const bytes = files.get(path);
      if (!bytes || bytes.byteLength > maxBytes) return undefined;
      return bytes.toString("utf8");
    },
    async put(path: string, bytes: Uint8Array) {
      files.set(path, Buffer.from(bytes));
    },
  };
  return drive as unknown as Drive;
}

const keyOf = (n: number) => n.toString(16).padStart(64, "0");

function manyAsks(count: number): PutAwayAsks {
  const asks: PutAwayAsks = {};
  for (let i = 1; i <= count; i++) asks[keyOf(i)] = 1_700_000_000_000 + i;
  return asks;
}

describe("readPutAwayAsks (#1150)", () => {
  test("reads the Admin's drive with an explicit timeout, so an unreachable peer cannot hang it", async () => {
    const readOpts: unknown[] = [];
    await readPutAwayAsks(fakeDrive(new Map(), readOpts));
    expect(readOpts).toEqual([{ timeoutMs: 2_000 }]);
  });

  test("a missing put-away file is still none", async () => {
    expect(await readPutAwayAsks(fakeDrive(new Map()))).toEqual({ ok: true, asks: {} });
  });
});

describe("writePutAwayAsks keeps the file under the read cap (#1173)", () => {
  test("drops the oldest asks until the file fits, and keeps the newest", async () => {
    const files = new Map<string, Buffer>();
    const drive = fakeDrive(files);
    expect(await writePutAwayAsks(drive, manyAsks(1000))).toEqual([null, undefined]);
    const stored = files.get(DRIVE_PATH_PUT_AWAY_ASKS) ?? Buffer.alloc(0);
    expect(stored.byteLength).toBeLessThan(65_536);
    const read = await readPutAwayAsks(drive);
    expect(read.ok).toBe(true);
    if (!read.ok) return;
    expect(read.asks[keyOf(1000)]).toBe(1_700_000_001_000);
    expect(read.asks[keyOf(1)]).toBeUndefined();
  });

  test("keeps the same JSON shape", async () => {
    const files = new Map<string, Buffer>();
    await writePutAwayAsks(fakeDrive(files), { [keyOf(1)]: 5 });
    const stored = JSON.parse(String(files.get(DRIVE_PATH_PUT_AWAY_ASKS)));
    expect(stored).toEqual({ version: 1, asks: { [keyOf(1)]: 5 } });
  });

  test("keeps every ask when the file already fits", () => {
    const asks = manyAsks(10);
    expect(fitPutAwayAsks(asks)).toEqual(asks);
  });
});
