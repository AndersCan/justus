import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vite-plus/test";
import type { Movie } from "./parse-movie";
import { parseMovie } from "./parse-movie";
import type { ReadBytes, VideoFile } from "./read-exactly";

const FIXTURE_DIR = fileURLToPath(new URL("../../../fixtures/video/", import.meta.url));
const MIB = 1024 * 1024;

interface FileOfOptions {
  size?: number;
}

interface OffsetOptions {
  offset: number;
}

interface PayloadOptions {
  payload?: Uint8Array;
}

interface TypeOptions {
  type: string;
}

function loadFixture(name: string): Uint8Array {
  return new Uint8Array(readFileSync(`${FIXTURE_DIR}${name}`));
}

function fileOf(bytes: Uint8Array, options: FileOfOptions = {}): VideoFile {
  const size = options.size ?? bytes.length;
  return { size, read: (offset, length) => Promise.resolve(bytes.slice(offset, offset + length)) };
}

function u32(bytes: Uint8Array, options: OffsetOptions): number {
  return new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength).getUint32(options.offset);
}

function typeAt(bytes: Uint8Array, options: OffsetOptions): string {
  return String.fromCharCode(...bytes.subarray(options.offset, options.offset + 4));
}

function findType(bytes: Uint8Array, options: TypeOptions): number {
  for (let index = 0; index + 4 <= bytes.length; index += 1) {
    if (typeAt(bytes, { offset: index }) === options.type) {
      return index;
    }
  }
  return -1;
}

function topBoxes(bytes: Uint8Array): Uint8Array[] {
  const boxes: Uint8Array[] = [];
  let offset = 0;
  while (offset < bytes.length) {
    const size = u32(bytes, { offset });
    boxes.push(bytes.slice(offset, offset + size));
    offset += size;
  }
  return boxes;
}

interface WriteTypeOptions {
  type: string;
}

function writeType(out: Uint8Array, options: WriteTypeOptions): void {
  for (let index = 0; index < 4; index += 1) {
    out[4 + index] = options.type.charCodeAt(index);
  }
}

function makeBox(type: string, options: PayloadOptions = {}): Uint8Array {
  const payload = options.payload ?? new Uint8Array(0);
  const out = new Uint8Array(8 + payload.length);
  new DataView(out.buffer).setUint32(0, out.length);
  writeType(out, { type });
  out.set(payload, 8);
  return out;
}

function makeLargeBox(type: string, options: PayloadOptions = {}): Uint8Array {
  const payload = options.payload ?? new Uint8Array(0);
  const out = new Uint8Array(16 + payload.length);
  const view = new DataView(out.buffer);
  view.setUint32(0, 1);
  writeType(out, { type });
  view.setUint32(12, out.length);
  out.set(payload, 16);
  return out;
}

function join(parts: Uint8Array[]): Uint8Array {
  const total = parts.reduce((sum, part) => sum + part.length, 0);
  const out = new Uint8Array(total);
  let position = 0;
  for (const part of parts) {
    out.set(part, position);
    position += part.length;
  }
  return out;
}

async function movieOf(file: VideoFile): Promise<Movie> {
  const result = await parseMovie(file);
  if (!result.ok) {
    throw new Error(`fault: ${result.reason}`);
  }
  return result.movie;
}

const clean = loadFixture("clean.mp4");
const [ftyp, moov, free, mdat] = topBoxes(clean);

describe("parseMovie fixtures", () => {
  it("reads clean.mp4: brand, layout, two tracks", async () => {
    const movie = await movieOf(fileOf(clean));
    expect(movie.brand).toBe("isom");
    expect(movie.layout).toBe("moov-first");
    expect(movie.foreign).toEqual([]);
    expect(movie.tracks.map((track) => track.kind)).toEqual(["video", "audio"]);
    const video = movie.tracks.find((track) => track.kind === "video");
    expect(video).toMatchObject({ displayed: { width: 160, height: 90 }, rotation: 0 });
    const durationMs = video?.durationMs ?? 0;
    expect(durationMs).toBeGreaterThan(2400);
    expect(durationMs).toBeLessThan(2600);
    const edit = video?.edit;
    const startMs = edit === undefined || edit === "complex" ? 0 : edit.startMs;
    expect(startMs).toBeLessThan(100);
  });

  it("reads moov-last.mp4 as moov-last", async () => {
    const movie = await movieOf(fileOf(loadFixture("moov-last.mp4")));
    expect(movie.layout).toBe("moov-last");
    expect(movie.brand).toBe("isom");
  });

  it("finds an other track in gps-track.mp4", async () => {
    const movie = await movieOf(fileOf(loadFixture("gps-track.mp4")));
    expect(movie.tracks.map((track) => track.kind)).toContain("other");
  });

  it("reads trimmed.mp4 with an edit starting after 900 ms", async () => {
    const movie = await movieOf(fileOf(loadFixture("trimmed.mp4")));
    const [first] = movie.tracks;
    const edit = first?.kind === "video" ? first.edit : undefined;
    const startMs = edit === undefined || edit === "complex" ? 0 : edit.startMs;
    expect(startMs).toBeGreaterThan(900);
  });

  it("reports rotated-90.mp4 displayed as 90x160", async () => {
    const movie = await movieOf(fileOf(loadFixture("rotated-90.mp4")));
    const video = movie.tracks.find((track) => track.kind === "video");
    expect(video).toMatchObject({ displayed: { width: 90, height: 160 } });
  });

  it("rejects fragmented.mp4", async () => {
    expect(await parseMovie(fileOf(loadFixture("fragmented.mp4")))).toEqual({
      ok: false,
      reason: "fragmented",
    });
  });

  it("rejects truncated.mp4", async () => {
    expect(await parseMovie(fileOf(loadFixture("truncated.mp4")))).toEqual({
      ok: false,
      reason: "truncated",
    });
  });
});

describe("parseMovie edited clean.mp4", () => {
  it("rejects a first box that is not ftyp", async () => {
    const bytes = join([makeBox("free"), ftyp, moov, free, mdat]);
    expect(await parseMovie(fileOf(bytes))).toEqual({ ok: false, reason: "not-mp4" });
  });

  it("reports truncated when there is no moov", async () => {
    expect(await parseMovie(fileOf(join([ftyp, free, mdat])))).toEqual({
      ok: false,
      reason: "truncated",
    });
  });

  it("reports malformed when there is no mdat", async () => {
    expect(await parseMovie(fileOf(join([ftyp, moov, free])))).toEqual({
      ok: false,
      reason: "malformed",
    });
  });

  it("reports malformed for two moov boxes", async () => {
    expect(await parseMovie(fileOf(join([ftyp, moov, moov, free, mdat])))).toEqual({
      ok: false,
      reason: "malformed",
    });
  });

  it("reports malformed for a 5-byte tail", async () => {
    expect(await parseMovie(fileOf(join([clean, new Uint8Array(5)])))).toEqual({
      ok: false,
      reason: "malformed",
    });
  });

  it("reports malformed for 70 small free boxes", async () => {
    const frees = Array.from({ length: 70 }, () => makeBox("free"));
    expect(await parseMovie(fileOf(join([clean, ...frees])))).toEqual({
      ok: false,
      reason: "malformed",
    });
  });

  it("accepts a last mdat with size 0 (runs to end of file)", async () => {
    const bytes = clean.slice();
    bytes.set([0, 0, 0, 0], clean.length - mdat.length);
    expect((await movieOf(fileOf(bytes))).layout).toBe("moov-first");
  });

  it("accepts a last mdat with a 64-bit size", async () => {
    const payload = mdat.subarray(8);
    const bytes = join([ftyp, moov, free, makeLargeBox("mdat", { payload })]);
    expect((await movieOf(fileOf(bytes))).tracks.length).toBe(2);
  });

  it("reports malformed for a 64-bit size above 2^53", async () => {
    const huge = makeLargeBox("mdat");
    new DataView(huge.buffer).setUint32(8, 0x00200000);
    expect(await parseMovie(fileOf(join([ftyp, moov, free, huge])))).toEqual({
      ok: false,
      reason: "malformed",
    });
  });

  it("refuses a 3 GB moov in a 4 GB file without a long read", async () => {
    const patched = clean.slice();
    new DataView(patched.buffer).setUint32(ftyp.length, 3 * 1024 * MIB);
    const lengths: number[] = [];
    const file: VideoFile = {
      size: 4 * 1024 * MIB,
      read: (offset, length) => {
        lengths.push(length);
        return Promise.resolve(patched.slice(offset, offset + length));
      },
    };
    expect(await parseMovie(file)).toEqual({ ok: false, reason: "index-too-big" });
    expect(Math.max(...lengths)).toBeLessThanOrEqual(4 * MIB);
  });

  it("reports unreadable when read rejects", async () => {
    const read: ReadBytes = () => Promise.reject(new Error("disk"));
    expect(await parseMovie({ size: clean.length, read })).toEqual({
      ok: false,
      reason: "unreadable",
    });
  });

  it("reports unreadable when read throws at once", async () => {
    const read: ReadBytes = () => {
      throw new Error("disk");
    };
    expect(await parseMovie({ size: clean.length, read })).toEqual({
      ok: false,
      reason: "unreadable",
    });
  });

  it("reports unreadable when read returns more bytes than asked", async () => {
    const read: ReadBytes = (_offset, length) => Promise.resolve(new Uint8Array(length + 1));
    expect(await parseMovie({ size: clean.length, read })).toEqual({
      ok: false,
      reason: "unreadable",
    });
  });

  it("reports unreadable when read returns undefined", async () => {
    const read: ReadBytes = () => Promise.resolve(undefined as unknown as Uint8Array);
    expect(await parseMovie({ size: clean.length, read })).toEqual({
      ok: false,
      reason: "unreadable",
    });
  });

  it("reports truncated when read returns fewer bytes than asked", async () => {
    const read: ReadBytes = (offset, length) =>
      Promise.resolve(clean.slice(offset, offset + length - 1));
    expect(await parseMovie({ size: clean.length, read })).toEqual({
      ok: false,
      reason: "truncated",
    });
  });

  it("reports malformed when dref flags are 0 (media in another file)", async () => {
    const bytes = clean.slice();
    const urlStart = findType(bytes, { type: "url " });
    bytes.set([0, 0, 0], urlStart + 5);
    expect(await parseMovie(fileOf(bytes))).toEqual({ ok: false, reason: "malformed" });
  });
});
