import c from "compact-encoding";
import Hypercore from "hypercore";
import Protomux from "protomux";
import { describe, expect, it } from "vite-plus/test";
import {
  MAX_PICTURE_BYTES,
  openPicture,
  PICTURE_NOT_JPEG,
  PICTURE_PROTOCOL,
} from "./peer-picture.ts";
import { openVersion, VERSION_PROTOCOL } from "./peer-version.ts";

interface NoiseEnd {
  opened: Promise<unknown>;
  on(event: "error", listener: () => void): unknown;
  destroy(): void;
}

interface ProtocolStream {
  pipe<T>(to: T): T;
  noiseStream: NoiseEnd;
}

/** The two ends of one real Noise connection, open (as the serve-gate tests make them). */
async function pair(): Promise<[NoiseEnd, NoiseEnd]> {
  // hypercore ships no types, so its stream is typed here by the shape the test uses.
  const streams: [ProtocolStream, ProtocolStream] = [
    Hypercore.createProtocolStream(true),
    Hypercore.createProtocolStream(false),
  ];
  const [a, b] = streams;
  a.pipe(b).pipe(a);
  const ends: [NoiseEnd, NoiseEnd] = [a.noiseStream, b.noiseStream];
  for (const end of ends) end.on("error", () => {});
  await Promise.all(ends.map((end) => end.opened));
  return ends;
}

function tick(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 50));
}

interface JpegOptions {
  fill?: number;
}

/** Bytes that start with the JPEG magic FF D8 FF, `size` long. */
function jpeg(size = 16, options: JpegOptions = {}): Uint8Array {
  const bytes = new Uint8Array(size).fill(options.fill ?? 0x11);
  bytes[0] = 0xff;
  bytes[1] = 0xd8;
  bytes[2] = 0xff;
  return bytes;
}

function same(actual: Uint8Array | undefined, expected: Uint8Array): boolean {
  return actual !== undefined && Buffer.from(actual).equals(Buffer.from(expected));
}

describe("openPicture", () => {
  it("round-trips a JPEG in both directions", async () => {
    const [a, b] = await pair();
    const onA: (Uint8Array | undefined)[] = [];
    const onB: (Uint8Array | undefined)[] = [];
    const aPicture = openPicture({ conn: a, onPicture: (p) => onA.push(p) });
    const bPicture = openPicture({ conn: b, onPicture: (p) => onB.push(p) });
    await tick();

    const one = jpeg(100, { fill: 0x01 });
    const two = jpeg(200, { fill: 0x02 });
    const sentA = aPicture.send(one);
    const sentB = bPicture.send(two);
    await tick();

    expect(sentA[0]).toBeNull();
    expect(sentB[0]).toBeNull();
    expect(onB).toHaveLength(1);
    expect(same(onB[0], one)).toBe(true);
    expect(onA).toHaveLength(1);
    expect(same(onA[0], two)).toBe(true);
  });

  it("undefined is no picture: sent as an empty message, received as undefined", async () => {
    const [a, b] = await pair();
    const received: (Uint8Array | undefined)[] = [];
    const aPicture = openPicture({ conn: a, onPicture: () => {} });
    openPicture({ conn: b, onPicture: (p) => received.push(p) });
    await tick();

    aPicture.send(jpeg());
    aPicture.send(undefined);
    await tick();

    expect(received).toHaveLength(2);
    expect(received[0]).toBeDefined();
    expect(received[1]).toBeUndefined();
  });

  it("refuses an oversized or non-JPEG picture when sending, without throwing", async () => {
    const [a] = await pair();
    const aPicture = openPicture({ conn: a, onPicture: () => {} });

    const oversized = aPicture.send(jpeg(MAX_PICTURE_BYTES + 1));
    const notJpeg = aPicture.send(new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0, 0]));
    const atCap = aPicture.send(jpeg(MAX_PICTURE_BYTES));

    expect([oversized[0]?.code, notJpeg[0]?.code, atCap[1] !== undefined]).toEqual([
      PICTURE_NOT_JPEG,
      PICTURE_NOT_JPEG,
      true,
    ]);
  });

  it("sends nothing for a refused picture and keeps the previous one", async () => {
    const [a, b] = await pair();
    const received: (Uint8Array | undefined)[] = [];
    const aPicture = openPicture({ conn: a, onPicture: () => {} });
    openPicture({ conn: b, onPicture: (p) => received.push(p) });
    await tick();

    aPicture.send(jpeg(16, { fill: 0x07 }));
    aPicture.send(new Uint8Array([1, 2, 3]));
    await tick();

    expect(received).toHaveLength(1);
  });

  it("ignores raw bad bytes from a peer: over the cap or not a JPEG go to onIgnored", async () => {
    const [a, b] = await pair();
    const received: (Uint8Array | undefined)[] = [];
    const ignored: Uint8Array[] = [];
    openPicture({
      conn: a,
      onPicture: (p) => received.push(p),
      onIgnored: (bytes) => ignored.push(bytes),
    });

    const raw = Protomux.from(b).createChannel({ protocol: PICTURE_PROTOCOL, unique: true });
    if (!raw) throw new Error("channel not created");
    const message = raw.addMessage({ encoding: c.buffer });
    raw.open();
    await tick();

    const notJpeg = new Uint8Array([1, 2, 3, 4]);
    message.send(jpeg(MAX_PICTURE_BYTES + 1));
    message.send(notJpeg);
    await tick();

    expect(received).toEqual([]);
    expect(ignored).toHaveLength(2);
    expect(ignored.map((bytes) => bytes.length)).toEqual([MAX_PICTURE_BYTES + 1, 4]);
    expect(Array.from(ignored[1] ?? [])).toEqual([1, 2, 3, 4]);
  });

  it("before open, delivers only the latest picture", async () => {
    const [a, b] = await pair();
    const received: (Uint8Array | undefined)[] = [];
    const aPicture = openPicture({ conn: a, onPicture: () => {} });
    aPicture.send(jpeg(10, { fill: 0x01 }));
    aPicture.send(jpeg(20, { fill: 0x02 }));
    const last = jpeg(30, { fill: 0x03 });
    aPicture.send(last);

    openPicture({ conn: b, onPicture: (p) => received.push(p) });
    await tick();

    expect(received).toHaveLength(1);
    expect(same(received[0], last)).toBe(true);
  });

  it("send after close does nothing", async () => {
    const [a, b] = await pair();
    const received: (Uint8Array | undefined)[] = [];
    const aPicture = openPicture({ conn: a, onPicture: () => {} });
    openPicture({ conn: b, onPicture: (p) => received.push(p) });
    await tick();

    a.destroy();
    await tick();
    const result = aPicture.send(jpeg());
    await tick();

    expect(result[0]).toBeNull();
    expect(received).toEqual([]);
  });

  it("a peer without this channel leaves other channels on the connection working", async () => {
    const [a, b] = await pair();
    const versionsA: number[] = [];
    const versionsB: number[] = [];

    // a has both channels; b has only the version channel.
    openVersion(a, 2, (v) => versionsA.push(v));
    openVersion(b, 1, (v) => versionsB.push(v));
    const aPicture = openPicture({ conn: a, onPicture: () => {} });
    await tick();

    const sent = aPicture.send(jpeg());
    await tick();

    expect(sent[1]).toEqual({});
    expect(versionsA).toEqual([1]);
    expect(versionsB).toEqual([2]);
    expect(VERSION_PROTOCOL).toBe("justus/version");
  });
});
