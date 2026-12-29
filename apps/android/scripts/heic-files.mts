#!/usr/bin/env node
/**
 * Makes the photos HeicConvertTest.kt reads, laid out as an iPhone does: 512 x 512 tiles of HEVC's Main Still
 * Picture profile, turned, in Display P3.
 * Needs ffmpeg with libx265. Usage: node heic-files.mts <folder with iphone-13-pro.heic, which gets the others>
 */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const TILE_SIDE = 512;
/** Display P3, in the order the tiles are stored: before the quarter turn. */
const COLOURS = ["0xC83C32", "0x3CAA50", "0x3250C8", "0xB4B4B4"];
/** Three quarter turns to the left are one to the right: a phone held upright. */
const TURNED_RIGHT = 3;
/** Marks a property a reader must understand to show the picture. */
const NEEDED = 0x80;

interface Size {
  width: number;
  height: number;
}

interface CodedPicture {
  /** The decoder's settings, as a whole `hvcC` box. */
  settings: Buffer;
  data: Buffer;
}

interface Item {
  type: string;
  properties: Buffer[];
  data: Buffer;
  isHidden?: boolean;
}

function uint8(...values: number[]): Buffer {
  return Buffer.from(values);
}

function uint16(...values: number[]): Buffer {
  return Buffer.concat(values.map((value) => uint8(value >> 8, value & 255)));
}

function uint32(...values: number[]): Buffer {
  return Buffer.concat(values.map((value) => uint16(value >>> 16, value & 0xffff)));
}

function box(type: string, ...body: Buffer[]): Buffer {
  const content = Buffer.concat(body);
  return Buffer.concat([uint32(content.length + 8), Buffer.from(type, "latin1"), content]);
}

function fullBox(type: string, ...body: Buffer[]): Buffer {
  return box(type, uint32(0), ...body);
}

function sizeBox(size: Size): Buffer {
  return fullBox("ispe", uint32(size.width, size.height));
}

interface FindBoxOptions {
  type: string;
}

/** The first box of this type, found by its name. */
function findBox(file: Buffer, options: FindBoxOptions): Buffer {
  const start = file.indexOf(options.type, 0, "latin1") - 4;
  assert.ok(start >= 0, `no ${options.type} box`);
  return file.subarray(start, start + file.readUInt32BE(start));
}

type Pixels = "yuvj420p" | "yuv420p10le";

interface EncodeOptions {
  pixels: Pixels;
}

/** One still picture: `filter` draws it. */
function encode(filter: string, options: EncodeOptions): CodedPicture {
  const folder = mkdtempSync(join(tmpdir(), "heic-files-"));
  const path = join(folder, "picture.mp4");
  const drawn = `${filter},scale=out_color_matrix=bt601:out_range=full,format=${options.pixels}`;
  const input = ["-f", "lavfi", "-i", drawn, "-frames:v", "1"];
  const codec = ["-c:v", "libx265", "-preset", "ultrafast", "-crf", "20", "-tag:v", "hvc1"];
  const colours = ["-color_range", "pc", "-colorspace", "smpte170m"];
  // Without the frame count, x265 writes a lone picture as "Main Intra", which no iPhone does.
  const still = options.pixels === "yuvj420p" ? ":ref=1:bframes=0:total-frames=1" : "";
  const extra = ["-x265-params", `log-level=error:info=0${still}`];
  const args = ["-loglevel", "error", "-y", ...input, ...codec, ...colours, ...extra, path];
  execFileSync("ffmpeg", args, { stdio: "inherit" });
  const file = readFileSync(path);
  rmSync(folder, { recursive: true });
  return {
    settings: findBox(file, { type: "hvcC" }),
    data: findBox(file, { type: "mdat" }).subarray(8),
  };
}

/** Noise gives the decoder about as much to read as a photo does. */
function drawTile(colour: string): string {
  return `color=c=${colour}:s=${TILE_SIDE}x${TILE_SIDE},format=gbrp,noise=alls=9`;
}

/** The last item is the picture. The others are its tiles, in rows from the top left. */
function heic(items: Item[]): Buffer {
  const properties = [...new Set(items.flatMap((item) => item.properties))];
  const infos = items.map(({ type, isHidden }, at) =>
    box(
      "infe",
      uint8(2, 0, 0, isHidden ? 1 : 0),
      uint16(at + 1, 0),
      Buffer.from(`${type}\0`, "latin1"),
    ),
  );
  const uses = items.map((item, at) => {
    const numbers = item.properties.map((property) => {
      // An iPhone marks all but the size as needed. Android 16 refuses a turn (`irot`) without that mark.
      const isNeeded = property.toString("latin1", 4, 8) !== "ispe";
      return properties.indexOf(property) + 1 + (isNeeded ? NEEDED : 0);
    });
    return Buffer.concat([uint16(at + 1), uint8(numbers.length, ...numbers)]);
  });
  const picture = items.length;
  const tiles = Array.from({ length: picture - 1 }, (_, at) => at + 1);
  const handler = fullBox("hdlr", uint32(0), Buffer.from("pict", "latin1"), Buffer.alloc(13));
  const ftyp = box("ftyp", Buffer.from("heic\0\0\0\0mif1heic", "latin1"));
  function metaAt(dataStart: number): Buffer {
    let start = dataStart;
    const places = items.map(({ data }, at) => {
      const place = Buffer.concat([uint16(at + 1, 0, 1), uint32(start, data.length)]);
      start += data.length;
      return place;
    });
    return fullBox(
      "meta",
      handler,
      fullBox("pitm", uint16(picture)),
      fullBox("iloc", uint8(0x44, 0), uint16(items.length), ...places),
      fullBox("iinf", uint16(items.length), ...infos),
      ...(tiles.length > 0
        ? [fullBox("iref", box("dimg", uint16(picture, tiles.length, ...tiles)))]
        : []),
      box("iprp", box("ipco", ...properties), fullBox("ipma", uint32(items.length), ...uses)),
    );
  }
  // Every number in it has a fixed length, so where the data starts does not change the length.
  const dataStart = ftyp.length + metaAt(0).length + 8;
  return Buffer.concat([ftyp, metaAt(dataStart), box("mdat", ...items.map((item) => item.data))]);
}

interface PhotoOptions extends Size {
  pixels: Pixels;
  /** The `colr` box. */
  profile: Buffer;
}

function tiledPhoto(options: PhotoOptions): Buffer {
  const { width, height, pixels, profile } = options;
  const columns = Math.ceil(width / TILE_SIDE);
  const rows = Math.ceil(height / TILE_SIDE);
  const tileSize = sizeBox({ width: TILE_SIDE, height: TILE_SIDE });
  // Four tiles are enough: every place in the picture has a copy of its own in the file.
  const quarters = COLOURS.map((colour): Item => {
    const { settings, data } = encode(drawTile(colour), { pixels });
    return { type: "hvc1", properties: [tileSize, settings, profile], data, isHidden: true };
  });
  const tiles = Array.from({ length: rows * columns }, (_, at) => {
    const isRight = at % columns >= columns / 2;
    const isLow = Math.floor(at / columns) >= rows / 2;
    const quarter = quarters[(isLow ? 2 : 0) + (isRight ? 1 : 0)];
    assert.ok(quarter);
    return quarter;
  });
  const grid: Item = {
    type: "grid",
    properties: [sizeBox(options), profile, box("irot", uint8(TURNED_RIGHT))],
    data: Buffer.concat([uint8(0, 0, rows - 1, columns - 1), uint16(width, height)]),
  };
  return heic([...tiles, grid]);
}

/** The whole photo as one picture. No iPhone does this, and many decoders stop at 4096 x 4096. */
function onePiecePhoto(options: PhotoOptions): Buffer {
  const { width, height, pixels, profile } = options;
  const { settings, data } = encode(`color=c=${COLOURS[0]}:s=${width}x${height}`, { pixels });
  return heic([{ type: "hvc1", properties: [sizeBox(options), settings, profile], data }]);
}

/** A picture kept as text in the iPhone app's tests. */
function iosTestPicture(name: string): Buffer {
  const file = new URL("../../ios/Tests/HdrPictures.swift", import.meta.url);
  const text = readFileSync(file, "utf8").split(`static let ${name} = data(`)[1];
  const base64 = text?.split('"""')[1];
  assert.ok(base64, `no ${name} in HdrPictures.swift`);
  return Buffer.from(base64, "base64");
}

function main(): void {
  const [folder] = process.argv.slice(2);
  assert.ok(folder, "usage: heic-files.mts <folder with iphone-13-pro.heic>");
  const profile = findBox(readFileSync(join(folder, "iphone-13-pro.heic")), { type: "colr" });
  const normal = { width: 4032, height: 3024, pixels: "yuvj420p", profile } as const;
  const large = { ...normal, width: 8064, height: 6048 };
  const files = {
    "12mp.heic": tiledPhoto(normal),
    "48mp.heic": tiledPhoto(large),
    "12mp-10-bit.heic": tiledPhoto({ ...normal, pixels: "yuv420p10le" }),
    "48mp-one-piece.heic": onePiecePhoto(large),
    "iso-layer.heic": iosTestPicture("isoHeic"),
  };
  for (const [name, bytes] of Object.entries(files)) writeFileSync(join(folder, name), bytes);
}

main();
