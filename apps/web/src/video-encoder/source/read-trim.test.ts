import { describe, expect, it } from "vite-plus/test";
import { EncoderError } from "../encoder-error";
import { readTrim, type ReadBytes, type TrackTrim } from "./read-trim";

const MEDIA_TIMESCALE = 1000;
const MOVIE_TIMESCALE = 1000;

interface Edit {
  duration: number;
  mediaTime: number;
  rate?: number;
}

function concat(...parts: Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0));
  let offset = 0;
  for (const part of parts) {
    out.set(part, offset);
    offset += part.length;
  }
  return out;
}

function encode(size: number, write: (view: DataView) => void): Uint8Array {
  const buffer = new ArrayBuffer(size);
  write(new DataView(buffer));
  return new Uint8Array(buffer);
}

const u32 = (value: number) => encode(4, (view) => view.setUint32(0, value));
const i32 = (value: number) => encode(4, (view) => view.setInt32(0, value));
const i16 = (value: number) => encode(2, (view) => view.setInt16(0, value));
const u64 = (value: bigint) => encode(8, (view) => view.setBigUint64(0, value));
const i64 = (value: bigint) => encode(8, (view) => view.setBigInt64(0, value));
const ascii = (text: string) => Uint8Array.from(text, (char) => char.charCodeAt(0));

function box(type: string, ...payload: Uint8Array[]): Uint8Array {
  const body = concat(...payload);
  return concat(u32(8 + body.length), ascii(type), body);
}

function largeBox(type: string, ...payload: Uint8Array[]): Uint8Array {
  const body = concat(...payload);
  return concat(u32(1), ascii(type), u64(BigInt(16 + body.length)), body);
}

function fullBox(type: string, version: number, ...payload: Uint8Array[]): Uint8Array {
  return box(type, Uint8Array.of(version, 0, 0, 0), ...payload);
}

const ftyp = box("ftyp", ascii("isom"), u32(0), ascii("isom"));
const mdat = (bytes: number) => box("mdat", new Uint8Array(bytes));
const mvhd = () => fullBox("mvhd", 0, u32(0), u32(0), u32(MOVIE_TIMESCALE), u32(0));
const tkhd = (trackId: number) => fullBox("tkhd", 0, u32(0), u32(0), u32(trackId));
const mdhd = () => fullBox("mdhd", 0, u32(0), u32(0), u32(MEDIA_TIMESCALE), u32(0));

function elst(version: 0 | 1, edits: Edit[]): Uint8Array {
  const entries = edits.map((edit) =>
    version === 1
      ? concat(u64(BigInt(edit.duration)), i64(BigInt(edit.mediaTime)), i16(edit.rate ?? 1), i16(0))
      : concat(u32(edit.duration), i32(edit.mediaTime), i16(edit.rate ?? 1), i16(0)),
  );
  return fullBox("elst", version, u32(edits.length), ...entries);
}

const edts = (version: 0 | 1, edits: Edit[]) => box("edts", elst(version, edits));
const track = (trackId: number, ...extra: Uint8Array[]) =>
  box("trak", tkhd(trackId), ...extra, box("mdia", mdhd()));
const moov = (...tracks: Uint8Array[]) => box("moov", mvhd(), ...tracks);

/** A trimmed track 2: shows media from 0.5 s for 2 s. */
const trimmedTrack = () => track(2, edts(0, [{ duration: 2000, mediaTime: 500 }]));

function readerFor(bytes: Uint8Array) {
  const ranges: { start: number; length: number }[] = [];
  const readBytes: ReadBytes = async (start, length) => {
    ranges.push({ start, length });
    return bytes.slice(start, start + length);
  };
  return { readBytes, ranges };
}

async function trimsOf(bytes: Uint8Array) {
  const reader = readerFor(bytes);
  const trims = await readTrim(reader.readBytes, { size: bytes.length });
  return { trims, ranges: reader.ranges };
}

async function errorOf(promise: Promise<unknown>): Promise<unknown> {
  try {
    await promise;
  } catch (error: unknown) {
    return error;
  }
  throw new Error("expected a rejection");
}

describe("readTrim", () => {
  it("finds the trim when moov is last", async () => {
    const bytes = concat(ftyp, mdat(64), moov(trimmedTrack()));
    const { trims } = await trimsOf(bytes);
    expect(trims.get(2)).toEqual({ startSeconds: 0.5, endSeconds: 2.5, delaySeconds: 0 });
  });

  it("leaves out tracks with no edit list", async () => {
    const bytes = concat(ftyp, moov(track(1), trimmedTrack()));
    const { trims } = await trimsOf(bytes);
    expect([...trims.keys()]).toEqual([2]);
  });

  it("reads a moov with a 64-bit box size", async () => {
    const bytes = concat(ftyp, largeBox("moov", mvhd(), trimmedTrack()));
    const { trims } = await trimsOf(bytes);
    expect(trims.get(2)).toEqual({ startSeconds: 0.5, endSeconds: 2.5, delaySeconds: 0 });
  });

  it("reads version 1 edit lists the same as version 0", async () => {
    const bytes = concat(ftyp, moov(track(2, edts(1, [{ duration: 2000, mediaTime: 500 }]))));
    const { trims } = await trimsOf(bytes);
    expect(trims.get(2)).toEqual({ startSeconds: 0.5, endSeconds: 2.5, delaySeconds: 0 });
  });

  it("turns a leading empty edit into a delay", async () => {
    const edits: Edit[] = [
      { duration: 1000, mediaTime: -1 },
      { duration: 3000, mediaTime: 0 },
    ];
    for (const version of [0, 1] as const) {
      const bytes = concat(ftyp, moov(track(2, edts(version, edits))));
      const { trims } = await trimsOf(bytes);
      expect(trims.get(2)).toEqual({ startSeconds: 0, endSeconds: 3, delaySeconds: 1 });
    }
  });

  it("ends the trim at the end of the shown segment", async () => {
    const bytes = concat(ftyp, moov(track(2, edts(0, [{ duration: 2000, mediaTime: 0 }]))));
    const { trims } = await trimsOf(bytes);
    expect(trims.get(2)).toEqual({ startSeconds: 0, endSeconds: 2, delaySeconds: 0 });
  });

  it("treats segment duration 0 as no end", async () => {
    const bytes = concat(ftyp, moov(track(2, edts(0, [{ duration: 0, mediaTime: 0 }]))));
    const { trims } = await trimsOf(bytes);
    expect(trims.get(2)).toEqual({ startSeconds: 0, endSeconds: Infinity, delaySeconds: 0 });
  });

  it("marks two real edits or a rate other than 1 as complex", async () => {
    const two = concat(
      ftyp,
      moov(
        track(
          2,
          edts(0, [
            { duration: 2000, mediaTime: 0 },
            { duration: 1000, mediaTime: 1000 },
          ]),
        ),
      ),
    );
    const fast = concat(ftyp, moov(track(2, edts(0, [{ duration: 2000, mediaTime: 0, rate: 2 }]))));
    const expected: TrackTrim = "complex";
    expect((await trimsOf(two)).trims.get(2)).toEqual(expected);
    expect((await trimsOf(fast)).trims.get(2)).toEqual(expected);
  });

  it("refuses a file cut off in its index as unreadable", async () => {
    const full = concat(ftyp, moov(trimmedTrack()));
    const truncated = full.slice(0, full.length - 10);
    const error = await errorOf(
      readTrim(readerFor(truncated).readBytes, { size: truncated.length }),
    );
    expect(error).toBeInstanceOf(EncoderError);
    expect(error).toMatchObject({ code: "unreadable" });
  });

  it("refuses a file cut off after its index", async () => {
    const full = concat(ftyp, moov(trimmedTrack()), mdat(4096));
    const { readBytes } = readerFor(full.slice(0, -1));
    const error = await errorOf(readTrim(readBytes, { size: full.length - 1 }));
    expect(error).toMatchObject({ code: "unreadable" });
  });

  it("refuses a file cut off in its footage behind a box with a rare name", async () => {
    const full = concat(ftyp, moov(trimmedTrack()), box("udta", u32(0)), mdat(4096));
    const { trims } = await trimsOf(full);
    expect(trims.has(2)).toBe(true);
    const { readBytes } = readerFor(full.slice(0, -1));
    const error = await errorOf(readTrim(readBytes, { size: full.length - 1 }));
    expect(error).toMatchObject({ code: "unreadable" });
  });

  it("returns an empty map for a non-MP4 file", async () => {
    const bytes = new TextEncoder().encode("RIFF\0\0\0\0WAVEfmt ");
    const { trims } = await trimsOf(bytes);
    expect(trims.size).toBe(0);
  });

  it("never reads the mdat payload, only its header", async () => {
    const mdatStart = ftyp.length;
    const mdatEnd = mdatStart + 4096 + 8;
    const bytes = concat(ftyp, mdat(4096), moov(trimmedTrack()));
    const { trims, ranges } = await trimsOf(bytes);
    const moovLength = bytes.length - mdatEnd;
    expect(trims.get(2)).toEqual({ startSeconds: 0.5, endSeconds: 2.5, delaySeconds: 0 });
    expect(ranges).toEqual([
      { start: 0, length: 16 },
      { start: mdatStart, length: 16 },
      { start: mdatEnd, length: 16 },
      { start: mdatEnd + 8, length: moovLength - 8 },
    ]);
  });
});
