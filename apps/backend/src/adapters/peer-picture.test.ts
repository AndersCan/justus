import { randomBytes } from "node:crypto";
import { Either } from "@mantaq/utils";
import c from "compact-encoding";
import Hypercore from "hypercore";
import Protomux from "protomux";
import { describe, expect, it, vi } from "vite-plus/test";
import {
  MAX_PICTURE_BYTES,
  openPicture,
  type PictureChannel,
  type PictureConnection,
  PICTURE_NOT_JPEG,
  PICTURE_PROTOCOL,
} from "./peer-picture.ts";
import { openVersion, VERSION_PROTOCOL } from "./peer-version.ts";
import {
  XWING_SEAL_OVERHEAD_BYTES,
  XWING_SEED_BYTES,
  type XwingKeyPair,
  xwingKeyPair,
  xwingOpen,
  xwingSeal,
} from "./x-wing.ts";

interface NoiseEnd extends PictureConnection {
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

function random(length: number): Uint8Array {
  return new Uint8Array(randomBytes(length));
}

function freshKeyPair(): XwingKeyPair {
  const made = xwingKeyPair(random(XWING_SEED_BYTES));
  if (Either.isLeft(made)) throw made[0];
  return made[1];
}

/** The associated data a seal made by `sender` carries: the role byte is the sender's, not the receiver's. */
function associatedData(sender: PictureConnection): Uint8Array {
  return Buffer.concat([
    Buffer.from("justus-picture/v2"),
    Buffer.from([0, sender.isInitiator ? 1 : 0]),
    sender.handshakeHash,
  ]);
}

interface SealForOptions {
  plain: Uint8Array;
  sender: PictureConnection;
}

function sealFor(key: Uint8Array, options: SealForOptions): Uint8Array {
  const made = xwingSeal(key, {
    plain: options.plain,
    associatedData: associatedData(options.sender),
    random,
  });
  if (Either.isLeft(made)) throw made[0];
  return made[1];
}

/** Opens a message `sender` sealed, with the phone's key pair. Undefined when it does not open. */
interface OpenFromOptions {
  keyPair: XwingKeyPair;
  sender: PictureConnection;
}

function openFrom(sealed: Uint8Array, options: OpenFromOptions): Uint8Array | undefined {
  const opened = xwingOpen(options.keyPair.secretKey, {
    sealed,
    associatedData: associatedData(options.sender),
  });
  return Either.getRight(opened);
}

interface Fresh {
  picture: PictureChannel;
  keyPair: XwingKeyPair;
  received: (Uint8Array | undefined)[];
  ignored: Uint8Array[];
}

/** Opens the picture channel on `conn` with a fresh key pair, recording what it hands on and what it ignores. */
function openFresh(conn: PictureConnection): Fresh {
  const keyPair = freshKeyPair();
  const received: (Uint8Array | undefined)[] = [];
  const ignored: Uint8Array[] = [];
  const picture = openPicture({
    conn,
    keyPair,
    random,
    onPicture: (p) => received.push(p),
    onIgnored: (bytes) => ignored.push(bytes),
  });
  return { picture, keyPair, received, ignored };
}

interface RawPeer {
  /** Message 0: a key. */
  key(bytes: Uint8Array): void;
  /** Message 1: a picture, sealed or not. */
  picture(bytes: Uint8Array): void;
}

/** A phone that speaks the wire by hand. Calls `onKey` and `onPicture` with what it receives in each slot. */
interface RawPeerOptions {
  onKey?: (bytes: Uint8Array) => void;
  onPicture?: (bytes: Uint8Array) => void;
  protocol?: string;
}

function rawPeer(conn: NoiseEnd, options: RawPeerOptions = {}): RawPeer {
  const { onKey = () => {}, onPicture = () => {}, protocol = PICTURE_PROTOCOL } = options;
  const channel = Protomux.from(conn).createChannel({ protocol, unique: true });
  if (!channel) throw new Error("channel not created");
  const key = channel.addMessage({
    encoding: c.buffer,
    onmessage: (bytes?: Uint8Array) => onKey(bytes ?? new Uint8Array(0)),
  });
  const picture = channel.addMessage({
    encoding: c.buffer,
    onmessage: (bytes?: Uint8Array) => onPicture(bytes ?? new Uint8Array(0)),
  });
  channel.open();
  return { key: (bytes) => key.send(bytes), picture: (bytes) => picture.send(bytes) };
}

describe("openPicture", () => {
  it("round-trips a JPEG in both directions", async () => {
    const [a, b] = await pair();
    const left = openFresh(a);
    const right = openFresh(b);
    await tick();

    const one = jpeg(100, { fill: 0x01 });
    const two = jpeg(200, { fill: 0x02 });
    const sentA = left.picture.send(one);
    const sentB = right.picture.send(two);
    await tick();

    expect(sentA[0]).toBeNull();
    expect(sentB[0]).toBeNull();
    expect(right.received).toHaveLength(1);
    expect(same(right.received[0], one)).toBe(true);
    expect(left.received).toHaveLength(1);
    expect(same(left.received[0], two)).toBe(true);
  });

  it("undefined is no picture: sent as an empty message, received as undefined", async () => {
    const [a, b] = await pair();
    const sender = openFresh(a);
    const receiver = openFresh(b);
    await tick();

    sender.picture.send(jpeg());
    sender.picture.send(undefined);
    await tick();

    expect(receiver.received).toHaveLength(2);
    expect(receiver.received[0]).toBeDefined();
    expect(receiver.received[1]).toBeUndefined();
  });

  it("refuses an oversized or non-JPEG picture when sending, without throwing", async () => {
    const [a] = await pair();
    const sender = openFresh(a);

    const oversized = sender.picture.send(jpeg(MAX_PICTURE_BYTES + 1));
    const notJpeg = sender.picture.send(new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0, 0]));
    const atCap = sender.picture.send(jpeg(MAX_PICTURE_BYTES));

    expect([oversized[0]?.code, notJpeg[0]?.code, atCap[1] !== undefined]).toEqual([
      PICTURE_NOT_JPEG,
      PICTURE_NOT_JPEG,
      true,
    ]);
  });

  it("sends nothing for a refused picture and keeps the previous one", async () => {
    const [a, b] = await pair();
    const sender = openFresh(a);
    const receiver = openFresh(b);
    await tick();

    sender.picture.send(jpeg(16, { fill: 0x07 }));
    sender.picture.send(new Uint8Array([1, 2, 3]));
    await tick();

    expect(receiver.received).toHaveLength(1);
  });

  it("ignores raw bad bytes from a peer: over the cap or not a JPEG go to onIgnored", async () => {
    const [a, b] = await pair();
    const receiver = openFresh(a);
    const raw = rawPeer(b);
    await tick();

    // Unsealed bytes fail to open, so they are ignored as they arrived; the last one is sealed and opens to 4 bytes.
    raw.picture(jpeg(MAX_PICTURE_BYTES + 1));
    raw.picture(
      sealFor(receiver.keyPair.publicKey, { plain: new Uint8Array([1, 2, 3, 4]), sender: b }),
    );
    await tick();

    expect(receiver.received).toEqual([]);
    expect(receiver.ignored).toHaveLength(2);
    expect(receiver.ignored.map((bytes) => bytes.length)).toEqual([MAX_PICTURE_BYTES + 1, 4]);
    expect(Array.from(receiver.ignored[1] ?? [])).toEqual([1, 2, 3, 4]);
  });

  it("before open, delivers only the latest picture", async () => {
    const [a, b] = await pair();
    const sender = openFresh(a);
    sender.picture.send(jpeg(10, { fill: 0x01 }));
    sender.picture.send(jpeg(20, { fill: 0x02 }));
    const last = jpeg(30, { fill: 0x03 });
    sender.picture.send(last);

    const receiver = openFresh(b);
    await tick();

    expect(receiver.received).toHaveLength(1);
    expect(same(receiver.received[0], last)).toBe(true);
  });

  it("send after close does nothing", async () => {
    const [a, b] = await pair();
    const sender = openFresh(a);
    const receiver = openFresh(b);
    await tick();

    a.destroy();
    await tick();
    const result = sender.picture.send(jpeg());
    await tick();

    expect(result[0]).toBeNull();
    expect(receiver.received).toEqual([]);
  });

  it("a peer without this channel leaves other channels on the connection working", async () => {
    const [a, b] = await pair();
    const versionsA: number[] = [];
    const versionsB: number[] = [];

    // a has both channels; b has only the version channel.
    openVersion(a, 2, (v) => versionsA.push(v));
    openVersion(b, 1, (v) => versionsB.push(v));
    const sender = openFresh(a);
    await tick();

    const sent = sender.picture.send(jpeg());
    await tick();

    expect(sent[1]).toEqual({});
    expect(versionsA).toEqual([1]);
    expect(versionsB).toEqual([2]);
    expect(VERSION_PROTOCOL).toBe("justus/version");
  });

  it("puts no JPEG on the wire: the peer gets a seal only its key opens", async () => {
    const [a, b] = await pair();
    const sender = openFresh(a);
    const phoneKey = freshKeyPair();
    const wire: Uint8Array[] = [];
    const raw = rawPeer(b, { onPicture: (bytes) => wire.push(bytes) });
    await tick();

    raw.key(phoneKey.publicKey);
    await tick();
    const one = jpeg(64, { fill: 0x21 });
    sender.picture.send(one);
    await tick();

    expect(wire).toHaveLength(1);
    const sealed = wire[0] ?? new Uint8Array(0);
    expect(Buffer.from(sealed).includes(Buffer.from(one))).toBe(false);
    expect(same(openFrom(sealed, { keyPair: phoneKey, sender: a }), one)).toBe(true);
  });

  it("a seal recorded on one connection is ignored on another", async () => {
    const phoneKey = freshKeyPair();
    const one = jpeg(64, { fill: 0x31 });

    // Connection 1: record the seal a sends to the phone's key.
    const [firstLeft, firstRight] = await pair();
    const sender = openFresh(firstLeft);
    const recorded: Uint8Array[] = [];
    const raw1 = rawPeer(firstRight, { onPicture: (bytes) => recorded.push(bytes) });
    await tick();
    raw1.key(phoneKey.publicKey);
    await tick();
    sender.picture.send(one);
    await tick();
    const sealed = recorded[0] ?? new Uint8Array(0);
    expect(same(openFrom(sealed, { keyPair: phoneKey, sender: firstLeft }), one)).toBe(true);

    // Connection 2: the same key pair receives, and the recorded seal arrives again.
    const [secondLeft, secondRight] = await pair();
    const receiver: { received: (Uint8Array | undefined)[]; ignored: Uint8Array[] } = {
      received: [],
      ignored: [],
    };
    openPicture({
      conn: secondRight,
      keyPair: phoneKey,
      random,
      onPicture: (p) => receiver.received.push(p),
      onIgnored: (bytes) => receiver.ignored.push(bytes),
    });
    const raw2 = rawPeer(secondLeft);
    await tick();
    raw2.picture(sealed);
    await tick();

    expect(receiver.received).toEqual([]);
    expect(receiver.ignored).toHaveLength(1);
    expect(same(receiver.ignored[0], sealed)).toBe(true);
  });

  it("a seal sent back to its own sender is ignored, though it opens with the sender's role", async () => {
    const [a, b] = await pair();
    const self = openFresh(a);
    const received: Uint8Array[] = [];
    // The raw peer announces a's own public key, then returns every picture a sends it.
    const raw: RawPeer = rawPeer(b, {
      onPicture: (bytes) => {
        received.push(bytes);
        raw.picture(bytes);
      },
    });
    await tick();
    raw.key(self.keyPair.publicKey);
    await tick();

    const one = jpeg(64, { fill: 0x41 });
    self.picture.send(one);
    await tick();

    expect(self.received).toEqual([]);
    expect(self.ignored).toHaveLength(1);
    expect(received).toHaveLength(1);
    const echoed = received[0] ?? new Uint8Array(0);
    expect(same(self.ignored[0], echoed)).toBe(true);
    // The bytes are a valid seal to this key under a's role: only the role in the associated data stops them.
    expect(same(openFrom(echoed, { keyPair: self.keyPair, sender: a }), one)).toBe(true);
  });

  it("send before the peer's key goes out once after it arrives, latest only", async () => {
    const [a, b] = await pair();
    const sender = openFresh(a);
    sender.picture.send(jpeg(10, { fill: 0x01 }));
    sender.picture.send(jpeg(20, { fill: 0x02 }));
    const last = jpeg(30, { fill: 0x03 });
    sender.picture.send(last);

    const phoneKey = freshKeyPair();
    const wire: Uint8Array[] = [];
    const raw = rawPeer(b, { onPicture: (bytes) => wire.push(bytes) });
    await tick();
    expect(wire).toEqual([]);

    raw.key(phoneKey.publicKey);
    await tick();

    expect(wire).toHaveLength(1);
    expect(
      same(openFrom(wire[0] ?? new Uint8Array(0), { keyPair: phoneKey, sender: a }), last),
    ).toBe(true);
  });

  it("a second key is ignored: later pictures stay sealed to the first", async () => {
    const [a, b] = await pair();
    const sender = openFresh(a);
    const first = freshKeyPair();
    const second = freshKeyPair();
    const wire: Uint8Array[] = [];
    const raw = rawPeer(b, { onPicture: (bytes) => wire.push(bytes) });
    await tick();

    raw.key(first.publicKey);
    await tick();
    raw.key(second.publicKey);
    await tick();
    expect(sender.ignored).toHaveLength(1);
    expect(same(sender.ignored[0], second.publicKey)).toBe(true);

    const one = jpeg(16, { fill: 0x09 });
    sender.picture.send(one);
    await tick();

    expect(wire).toHaveLength(1);
    expect(same(openFrom(wire[0] ?? new Uint8Array(0), { keyPair: first, sender: a }), one)).toBe(
      true,
    );
    expect(openFrom(wire[0] ?? new Uint8Array(0), { keyPair: second, sender: a })).toBeUndefined();
  });

  it("a key of 1216 bytes of 0xff does not throw, sends nothing, and send returns no error", async () => {
    const [a, b] = await pair();
    const sender = openFresh(a);
    const wire: Uint8Array[] = [];
    const raw = rawPeer(b, { onPicture: (bytes) => wire.push(bytes) });
    await tick();

    raw.key(new Uint8Array(1216).fill(0xff));
    await tick();
    expect(() => sender.picture.send(jpeg())).not.toThrow();
    await tick();

    expect(sender.picture.send(jpeg())[0]).toBeNull();
    await tick();
    expect(wire).toEqual([]);
  });

  it("ignores a tampered seal and a seal over the cap, without throwing", async () => {
    const [a, b] = await pair();
    const receiver = openFresh(a);
    const raw = rawPeer(b);
    await tick();

    const sealed = sealFor(receiver.keyPair.publicKey, { plain: jpeg(16), sender: b });
    const tampered = sealed.slice();
    tampered[tampered.length - 1] = (tampered[tampered.length - 1] ?? 0) ^ 0x01;
    const oversized = new Uint8Array(XWING_SEAL_OVERHEAD_BYTES + MAX_PICTURE_BYTES + 1);
    expect(() => {
      raw.picture(tampered);
      raw.picture(oversized);
    }).not.toThrow();
    await tick();

    expect(receiver.received).toEqual([]);
    expect(receiver.ignored.map((bytes) => bytes.length)).toEqual([
      sealed.length,
      oversized.length,
    ]);
  });

  it("an old phone that only opens justus/picture gets nothing", async () => {
    const [a, b] = await pair();
    const receiver = openFresh(a);
    const oldPhone: Uint8Array[] = [];
    const old = rawPeer(b, {
      onPicture: (bytes) => oldPhone.push(bytes),
      protocol: "justus/picture",
    });
    await tick();

    old.key(freshKeyPair().publicKey);
    old.picture(jpeg());
    const sent = receiver.picture.send(jpeg());
    await tick();

    expect(sent[0]).toBeNull();
    expect({ received: receiver.received, ignored: receiver.ignored, oldPhone }).toEqual({
      received: [],
      ignored: [],
      oldPhone: [],
    });
  });

  it("after 64 sealed messages on one connection, further ones are ignored", async () => {
    const [a, b] = await pair();
    const receiver = openFresh(a);
    const raw = rawPeer(b);
    await tick();

    const sealedAll = Array.from({ length: 65 }, () =>
      sealFor(receiver.keyPair.publicKey, { plain: jpeg(16), sender: b }),
    );
    for (const sealed of sealedAll) raw.picture(sealed);
    await vi.waitFor(() => expect(receiver.ignored).toHaveLength(1), {
      timeout: 10_000,
      interval: 50,
    });

    expect(receiver.received).toHaveLength(64);
    expect(same(receiver.ignored[0], sealedAll[64] ?? new Uint8Array(0))).toBe(true);
  });

  it("'no picture' is sealed too: message 1 is not empty on the wire and arrives as undefined", async () => {
    const phoneKey = freshKeyPair();

    const [firstLeft, firstRight] = await pair();
    const wireSender = openFresh(firstLeft);
    const wire: Uint8Array[] = [];
    const raw = rawPeer(firstRight, { onPicture: (bytes) => wire.push(bytes) });
    await tick();
    raw.key(phoneKey.publicKey);
    await tick();
    wireSender.picture.send(undefined);
    await tick();

    expect(wire).toHaveLength(1);
    const sealed = wire[0] ?? new Uint8Array(0);
    expect({
      sealedOnWire: sealed.length > 0,
      openedLength: openFrom(sealed, { keyPair: phoneKey, sender: firstLeft })?.length,
    }).toEqual({ sealedOnWire: true, openedLength: 0 });

    const [secondLeft, secondRight] = await pair();
    const sender = openFresh(secondLeft);
    const receiver = openFresh(secondRight);
    await tick();
    sender.picture.send(undefined);
    await tick();
    expect(receiver.received).toEqual([undefined]);
  });
});
