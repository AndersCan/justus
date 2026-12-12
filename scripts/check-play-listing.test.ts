import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  imageProblems,
  listingProblems,
  listingReport,
  playLength,
  pngHeader,
  problemLine,
  readLargeScreens,
  readListing,
  runCheck,
  unsafeListDir,
  unsafeReadFile,
  // @ts-expect-error check-play-listing.mjs is a plain script without type declarations
} from "./check-play-listing.mjs";
import { expect, test } from "vite-plus/test";

test.each([
  ["abc\n", 3],
  ["abc\r\n", 3],
  ["abc\n\n", 4],
  ["é".repeat(80), 80],
  ["😀".repeat(80), 80],
  ["", 0],
])("playLength(%j) is %i", (text, expected) => {
  expect(playLength(text)).toBe(expected);
});

test.each([
  ["en-US/title.txt", 30],
  ["en-US/short_description.txt", 80],
  ["en-US/full_description.txt", 4000],
  ["en-US/changelogs/42.txt", 500],
])("%s passes at %i characters and fails one over", (file, limit) => {
  expect(listingProblems([{ path: file, text: "a".repeat(limit) + "\n" }])).toEqual([]);
  expect(listingProblems([{ path: file, text: "a".repeat(limit + 1) + "\n" }])).toEqual([
    { path: file, length: limit + 1, limit },
  ]);
});

test("counts code points, not bytes or UTF-16 units", () => {
  const file = "en-US/short_description.txt";
  expect(listingProblems([{ path: file, text: "é".repeat(80) }])).toEqual([]);
  expect(listingProblems([{ path: file, text: "😀".repeat(80) }])).toEqual([]);
});

test("ignores files Play does not limit here", () => {
  expect(listingProblems([{ path: "en-US/video.txt", text: "a".repeat(5000) }])).toEqual([]);
});

test("problemLine names the file, its length and the limit", () => {
  expect(problemLine({ path: "apps/x/en-US/short_description.txt", length: 93, limit: 80 })).toBe(
    "apps/x/en-US/short_description.txt is 93 characters; Play allows 80",
  );
});

test("readListing reads the limited text files, sorted", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "listing-"));
  const write = (rel: string, text: string) => {
    fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true });
    fs.writeFileSync(path.join(dir, rel), text);
  };
  write("en-US/title.txt", "T");
  write("en-US/short_description.txt", "S");
  write("en-US/video.txt", "V");
  write("en-US/changelogs/2.txt", "two");
  write("en-US/changelogs/10.txt", "ten");
  write("en-US/images/x.png", "png");
  write("README", "readme");
  expect(readListing(dir)).toEqual([
    { path: path.join(dir, "en-US/title.txt"), text: "T" },
    { path: path.join(dir, "en-US/short_description.txt"), text: "S" },
    { path: path.join(dir, "en-US/changelogs/10.txt"), text: "ten" },
    { path: path.join(dir, "en-US/changelogs/2.txt"), text: "two" },
  ]);
});

interface PngOptions {
  height: number;
  colorType?: number;
  chunk?: string;
}

/** A PNG's signature and IHDR chunk, enough for pngHeader and imageProblems. */
function pngBytes(width: number, options: PngOptions): Buffer {
  const bytes = Buffer.alloc(33);
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(bytes, 0);
  bytes.writeUInt32BE(13, 8);
  bytes.write(options.chunk ?? "IHDR", 12, "ascii");
  bytes.writeUInt32BE(width, 16);
  bytes.writeUInt32BE(options.height, 20);
  bytes[24] = 8;
  bytes[25] = options.colorType ?? 2;
  return bytes;
}

interface ShotsOptions {
  width?: number;
  height?: number;
  colorType?: number;
}

/** Screenshot files 01_shot.png, 02_shot.png, … in the folder "f". */
function shots(count: number, options: ShotsOptions = {}) {
  const width = options.width ?? 1080;
  const height = options.height ?? 1920;
  const colorType = options.colorType ?? 2;
  return shotNames(count).map((name) => ({
    name,
    buffer: pngBytes(width, { height, colorType }),
  }));
}

function shotNames(count: number): string[] {
  const names: string[] = [];
  for (let i = 1; i <= count; i++) names.push(`0${i}_shot.png`);
  return names;
}

/** The same problem line for each of the four shots in folder "f". */
function perShot(text: string): string[] {
  return shotNames(4).map((name) => `f/${name} ${text}`);
}

test("pngHeader reads the width, height and colour type", () => {
  expect(pngHeader(pngBytes(1080, { height: 1920, colorType: 6 }))).toEqual({
    width: 1080,
    height: 1920,
    colorType: 6,
  });
});

test("pngHeader is undefined for anything but a PNG header", () => {
  const bytes = pngBytes(1080, { height: 1920 });
  expect(pngHeader(bytes.subarray(0, 25))).toBeUndefined();
  expect(pngHeader(bytes.subarray(0, 26))).toEqual({ width: 1080, height: 1920, colorType: 2 });
  const badSignature = Buffer.from(bytes);
  badSignature[0] = 0x88;
  expect(pngHeader(badSignature)).toBeUndefined();
  expect(pngHeader(pngBytes(1080, { height: 1920, chunk: "IDAT" }))).toBeUndefined();
  expect(pngHeader(Buffer.from("not a png at all, just text"))).toBeUndefined();
});

test.each([
  ["portrait 9:16", 1080, 1920],
  ["landscape 16:9", 1920, 1080],
  ["the largest side allowed", 7680, 4320],
])("imageProblems accepts five RGB PNGs, %s", (_label, width, height) => {
  expect(imageProblems("f", { files: shots(5, { width, height }) })).toEqual([]);
});

test.each([4, 8])("imageProblems accepts %i screenshots", (count) => {
  expect(imageProblems("f", { files: shots(count) })).toEqual([]);
});

test("imageProblems asks for screenshots when the folder is empty", () => {
  expect(imageProblems("f", { files: [] })).toEqual(["f: no screenshots; Play needs at least 4"]);
});

test.each([3, 9])("imageProblems counts %i screenshots as a problem", (count) => {
  expect(imageProblems("f", { files: shots(count) })).toEqual([
    `f: ${count} screenshots; Play needs 4 to 8`,
  ]);
});

test("imageProblems names a file that is not a PNG and checks the rest", () => {
  const files = [...shots(3), { name: "photo.jpg", buffer: Buffer.from("jpeg bytes") }];
  expect(imageProblems("f", { files })).toEqual(["f/photo.jpg is not a PNG"]);
});

test("imageProblems rejects a ratio that is not exactly 9:16 or 16:9", () => {
  expect(imageProblems("f", { files: shots(4, { width: 1200, height: 1920 }) })).toEqual(
    perShot("is 1200x1920; Play needs exactly 9:16 or 16:9"),
  );
});

test("imageProblems rejects a side below 1080 px", () => {
  expect(imageProblems("f", { files: shots(4, { width: 960, height: 540 }) })).toEqual(
    perShot("is 960x540; each side must be 1080-7680 px"),
  );
});

test("imageProblems rejects a side above 7680 px", () => {
  expect(imageProblems("f", { files: shots(4, { width: 8640, height: 4860 }) })).toEqual(
    perShot("is 8640x4860; each side must be 1080-7680 px"),
  );
});

test.each([4, 6])("imageProblems rejects colour type %i, which has alpha", (colorType) => {
  expect(imageProblems("f", { files: shots(4, { colorType }) })).toEqual(
    perShot(`has alpha (colour type ${colorType}); Play needs RGB`),
  );
});

test("imageProblems rejects a non-RGB colour type without alpha", () => {
  expect(imageProblems("f", { files: shots(4, { colorType: 0 }) })).toEqual(
    perShot("is colour type 0; Play needs RGB (type 2)"),
  );
});

test("readLargeScreens lists each large-screen folder of each locale, with its PNG files", () => {
  interface DirentOptions {
    kind: "dir" | "file";
  }
  function dirent(name: string, options: DirentOptions) {
    return {
      name,
      isDirectory: () => options.kind === "dir",
      isFile: () => options.kind === "file",
    };
  }
  const seven = path.join("meta", "en-US", "images", "sevenInchScreenshots");
  const tree: Record<string, object[]> = {
    meta: [dirent("en-US", { kind: "dir" }), dirent("notes.txt", { kind: "file" })],
    [seven]: [
      dirent("b.png", { kind: "file" }),
      dirent("a.png", { kind: "file" }),
      dirent("sub", { kind: "dir" }),
    ],
  };
  const screens = readLargeScreens("meta", {
    listDir: (dir: string) => tree[dir] ?? [],
    readFile: (file: string) => Buffer.from(file),
  });
  expect(screens).toEqual([
    {
      locale: "en-US",
      folder: "sevenInchScreenshots",
      dir: seven,
      files: [
        { name: "a.png", buffer: Buffer.from(path.join(seven, "a.png")) },
        { name: "b.png", buffer: Buffer.from(path.join(seven, "b.png")) },
      ],
    },
    {
      locale: "en-US",
      folder: "tenInchScreenshots",
      dir: path.join("meta", "en-US", "images", "tenInchScreenshots"),
      files: [],
    },
    {
      locale: "en-US",
      folder: "chromebookScreenshots",
      dir: path.join("meta", "en-US", "images", "chromebookScreenshots"),
      files: [],
    },
  ]);
});

test("listingReport passes a valid listing and names the counts", () => {
  const screens = [
    { locale: "en-US", folder: "sevenInchScreenshots", dir: "/r/a", files: shots(5) },
    { locale: "en-US", folder: "tenInchScreenshots", dir: "/r/b", files: shots(5) },
    { locale: "en-US", folder: "chromebookScreenshots", dir: "/r/c", files: shots(5) },
  ];
  expect(
    listingReport({ files: [{ path: "en-US/title.txt", text: "T" }], screens, root: "/r" }),
  ).toEqual({
    errors: [],
    lines: [
      "Play listing text: 1 file(s) within Play's limits.",
      "Play listing images: sevenInchScreenshots 5, tenInchScreenshots 5, chromebookScreenshots 5 valid.",
    ],
  });
});

test("listingReport counts only the first locale", () => {
  const screens = [
    { locale: "en-US", folder: "sevenInchScreenshots", dir: "/r/a", files: shots(5) },
    { locale: "fr-FR", folder: "sevenInchScreenshots", dir: "/r/f", files: shots(2) },
  ];
  const { lines } = listingReport({ files: [], screens, root: "/r" });
  expect(lines[1]).toBe("Play listing images: sevenInchScreenshots 5 valid.");
});

test("listingReport names a text problem and asks for shorter text", () => {
  const files = [{ path: "en-US/title.txt", text: "a".repeat(31) }];
  expect(listingReport({ files, screens: [], root: "/r" }).errors).toEqual([
    "en-US/title.txt is 31 characters; Play allows 30",
    "Shorten the text, or check the limit in Play Console.",
  ]);
});

test("listingReport names an image problem with its folder and asks for a retake", () => {
  const dir = "/r/en-US/images/tenInchScreenshots";
  const screens = [{ locale: "en-US", folder: "tenInchScreenshots", dir, files: shots(3) }];
  expect(listingReport({ files: [], screens, root: "/r" }).errors).toEqual([
    "en-US/images/tenInchScreenshots: 3 screenshots; Play needs 4 to 8",
    "Retake the large-screen sets with the store-captures workflow.",
  ]);
});

test("listingReport gives both hints when text and images both fail", () => {
  const files = [{ path: "en-US/title.txt", text: "a".repeat(31) }];
  const dir = "/r/t";
  const screens = [{ locale: "en-US", folder: "tenInchScreenshots", dir, files: [] }];
  expect(listingReport({ files, screens, root: "/r" }).errors).toEqual([
    "en-US/title.txt is 31 characters; Play allows 30",
    "Shorten the text, or check the limit in Play Console.",
    "t: no screenshots; Play needs at least 4",
    "Retake the large-screen sets with the store-captures workflow.",
  ]);
});

test("unsafeListDir gives no entries for a missing folder", () => {
  expect(unsafeListDir(path.join("no-such-listing-folder", "images"))).toEqual([]);
});

test("unsafeReadFile returns the file's bytes", () => {
  const script = fileURLToPath(new URL("./check-play-listing.mjs", import.meta.url));
  expect(unsafeReadFile(script).toString("utf8", 0, 6)).toBe("import");
});

test("the committed listing passes the check", () => {
  const script = fileURLToPath(new URL("./check-play-listing.mjs", import.meta.url));
  const stdout = execFileSync(process.execPath, [script], { encoding: "utf8" });
  expect(stdout).toBe(
    "Play listing text: 3 file(s) within Play's limits.\nPlay listing images: sevenInchScreenshots 5, tenInchScreenshots 5, chromebookScreenshots 5 valid.\n",
  );
});

const ROOT = "/repo";
const LOCALE_DIR = path.join(ROOT, "apps", "android", "fastlane", "metadata", "android", "en-US");
const TITLE = { path: path.join(LOCALE_DIR, "title.txt"), text: "Justus" };

/** runCheck with fake I/O: one title file, the given screen sets, and captured lines. */
function runFake(screens: { folder: string; files: { name: string; buffer: Buffer }[] }[]) {
  const out: string[] = [];
  const err: string[] = [];
  const code = runCheck(ROOT, {
    out: (line: string) => out.push(line),
    err: (line: string) => err.push(line),
    exists: () => true,
    listing: () => [TITLE],
    screens: () =>
      screens.map((screen) => ({
        locale: "en-US",
        dir: path.join(LOCALE_DIR, "images", screen.folder),
        ...screen,
      })),
  });
  return { code, out, err };
}

test("runCheck prints the counts and returns 0 for a valid large-screen set", () => {
  const seven = { folder: "sevenInchScreenshots", files: shots(4) };
  expect(runFake([seven])).toEqual({
    code: 0,
    out: [
      "Play listing text: 1 file(s) within Play's limits.",
      "Play listing images: sevenInchScreenshots 4 valid.",
    ],
    err: [],
  });
});

test("runCheck names a bad large-screen image on stderr and returns 1", () => {
  const chromebook = {
    folder: "chromebookScreenshots",
    files: shots(4, { width: 1000, height: 1000 }),
  };
  const where = "apps/android/fastlane/metadata/android/en-US/images/chromebookScreenshots";
  const shotErrors = ["01", "02", "03", "04"].flatMap((n) => [
    `${where}/${n}_shot.png is 1000x1000; Play needs exactly 9:16 or 16:9`,
    `${where}/${n}_shot.png is 1000x1000; each side must be 1080-7680 px`,
  ]);
  expect(runFake([chromebook])).toEqual({
    code: 1,
    out: [],
    err: [...shotErrors, "Retake the large-screen sets with the store-captures workflow."],
  });
});

test("runCheck fails with the no-listing message when the metadata folder is missing", () => {
  const err: string[] = [];
  expect(
    runCheck(ROOT, { out: () => {}, err: (line: string) => err.push(line), exists: () => false }),
  ).toBe(1);
  expect(err).toEqual([
    "check-play-listing: no listing at apps/android/fastlane/metadata/android; update METADATA_DIR if it moved",
  ]);
});

test("runCheck fails when the listing has no text files", () => {
  const err: string[] = [];
  const code = runCheck(ROOT, {
    out: () => {},
    err: (line: string) => err.push(line),
    exists: () => true,
    listing: () => [],
    screens: () => [],
  });
  expect({ code, err }).toEqual({
    code: 1,
    err: ["check-play-listing: no listing text under apps/android/fastlane/metadata/android"],
  });
});
