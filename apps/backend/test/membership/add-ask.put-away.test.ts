import { describe, expect, test } from "vite-plus/test";
import {
  DRIVE_PATH_PUT_AWAY_ASKS,
  readPutAwayAsks,
  writePutAwayAsks,
  type PutAwayAsks,
} from "../../src/membership/add-ask.ts";
import type { Drive } from "../../src/ports/drive-store.ts";

/**
 * A drive holding files in memory, reading like the Hyperdrive adapter: undefined when missing or over `maxBytes`.
 * `readError` makes every read throw, as a timed-out peer does.
 */
interface FakeDriveOptions {
  readOpts?: unknown[];
  readError?: string;
}

function fakeDrive(files: Map<string, Buffer>, options: FakeDriveOptions = {}): Drive {
  const drive = {
    key: "",
    discoveryKey: "",
    async readSmall(path: string, maxBytes: number, readOpts?: unknown) {
      options.readOpts?.push(readOpts);
      if (options.readError !== undefined) throw new Error(options.readError);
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

/** The file's byte count for `asks`, as written. */
function bytesOf(asks: PutAwayAsks) {
  return Buffer.byteLength(JSON.stringify({ version: 1, asks }));
}

/** 808 asks whose file is exactly `target` bytes: the first few get a 14-digit `askedAt`, one byte each more. */
function asksOfBytes(target: number): PutAwayAsks {
  const count = 808;
  const extra = target - bytesOf(manyAsks(count));
  const asks: PutAwayAsks = {};
  for (let i = 1; i <= count; i++) {
    asks[keyOf(i)] = i <= extra ? 10_000_000_000_000 + i : 1_700_000_000_000 + i;
  }
  return asks;
}

describe("readPutAwayAsks (#1150)", () => {
  test("reads the Admin's drive with an explicit timeout, so an unreachable peer cannot hang it", async () => {
    const readOpts: unknown[] = [];
    await readPutAwayAsks(fakeDrive(new Map(), { readOpts }));
    expect(readOpts).toEqual([{ timeoutMs: 2_000 }]);
  });

  test("a missing put-away file is still none", async () => {
    expect(await readPutAwayAsks(fakeDrive(new Map()))).toEqual({ ok: true, asks: {} });
  });

  test("a read that throws is an error, never none", async () => {
    const drive = fakeDrive(new Map(), { readError: "timed out" });
    expect(await readPutAwayAsks(drive)).toEqual({ ok: false, reason: "timed out" });
  });
});

describe("writePutAwayAsks never drops a put-away ask (#1173)", () => {
  test("refuses a set too big to read, writes nothing, and keeps the file it had", async () => {
    const files = new Map<string, Buffer>();
    const drive = fakeDrive(files);
    const [firstFailure] = await writePutAwayAsks(drive, manyAsks(10));
    expect(firstFailure).toBeNull();
    const before = files.get(DRIVE_PATH_PUT_AWAY_ASKS);
    const [failed] = await writePutAwayAsks(drive, manyAsks(1000));
    expect(failed).toEqual({ reason: "the list of put-away asks is full" });
    expect(files.get(DRIVE_PATH_PUT_AWAY_ASKS)).toEqual(before);
  });

  test("a set one byte under the cap is written in full, and every ask reads back", async () => {
    const files = new Map<string, Buffer>();
    const drive = fakeDrive(files);
    const asks = asksOfBytes(65_535);
    expect(bytesOf(asks)).toBe(65_535);
    const [failed] = await writePutAwayAsks(drive, asks);
    expect(failed).toBeNull();
    expect(await readPutAwayAsks(drive)).toEqual({ ok: true, asks });
  });

  test("a set at the cap is refused", async () => {
    const files = new Map<string, Buffer>();
    const asks = asksOfBytes(65_536);
    expect(bytesOf(asks)).toBe(65_536);
    const [failed] = await writePutAwayAsks(fakeDrive(files), asks);
    expect(failed).toEqual({ reason: "the list of put-away asks is full" });
    expect(files.has(DRIVE_PATH_PUT_AWAY_ASKS)).toBe(false);
  });

  test("keeps the same JSON shape", async () => {
    const files = new Map<string, Buffer>();
    await writePutAwayAsks(fakeDrive(files), { [keyOf(1)]: 5 });
    const stored = JSON.parse(String(files.get(DRIVE_PATH_PUT_AWAY_ASKS)));
    expect(stored).toEqual({ version: 1, asks: { [keyOf(1)]: 5 } });
  });
});
