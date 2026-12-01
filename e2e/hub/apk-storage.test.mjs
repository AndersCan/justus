import { chmodSync, mkdirSync, mkdtempSync, symlinkSync, writeFileSync } from "node:fs";
import { copyApkStorage, secretsIn } from "../device/apk-storage.mjs";
import { describe, expect, it } from "vite-plus/test";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

const KEY = "f274dfd3f13400b54b2101ab03d160b4c2303f79e1d78c9ce157cb01bbd2b6d8";
const PHOTO = Buffer.from(Array.from({ length: 256 }, (_, i) => (i * 7) % 256));

function folder(files) {
  const dir = mkdtempSync(join(tmpdir(), "storage-"));
  for (const [path, content] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, path)), { recursive: true });
    writeFileSync(join(dir, path), content);
  }
  return dir;
}

/** A stand-in for adb: answers only `exec-out tar` of the app's folder, by tarring `device`, then exits `code`. */
function stubAdb(device, code = 0) {
  const adb = join(mkdtempSync(join(tmpdir(), "adb-")), "adb");
  writeFileSync(
    adb,
    `#!/bin/bash
[ "$*" = "-s emu exec-out tar -C /data/data/app.id -cf - ." ] || exit 64
tar -C ${device} -cf - .
exit ${code}
`,
  );
  chmodSync(adb, 0o755);
  return adb;
}

function copy(adb, dir = folder({})) {
  return copyApkStorage({ adb, serial: "emu", app: "app.id", dir });
}

const STORED = {
  "app_data/justus.json": "{}",
  "app_data/corestore/db/000003.log": "x",
};

describe("copyApkStorage", () => {
  it("copies every file of the app's folder", async () => {
    const dir = folder({});
    const device = folder({ ...STORED, "cache/webapp/a/b.bin": PHOTO });
    expect(await copy(stubAdb(device), dir)).toEqual({ files: 3, error: "" });
    expect(secretsIn(dir, [{ label: "photo", bytes: PHOTO }])).toEqual([
      "photo: cache/webapp/a/b.bin",
    ]);
  });
  it("is no error when tar exits 1 after the state file and the photo store arrived", async () => {
    expect(await copy(stubAdb(folder(STORED), 1))).toEqual({ files: 2, error: "" });
  });
  it("returns an error when no justus.json arrived", async () => {
    const device = folder({ "app_data/corestore/db/000003.log": "x" });
    expect(await copy(stubAdb(device))).toEqual({
      files: 1,
      error: "Ben's app storage was not read: no justus.json",
    });
  });
  it("returns an error when nothing under a corestore folder arrived", async () => {
    const device = folder({ "app_data/justus.json": "{}", "app_data/corestore": "a file" });
    expect(await copy(stubAdb(device))).toEqual({
      files: 2,
      error: "Ben's app storage was not read: no file under corestore/",
    });
  });
  it("returns an error when the unpacking tar does not start", async () => {
    const adb = stubAdb(folder(STORED));
    const path = process.env.PATH;
    process.env.PATH = "/no/such/bin";
    try {
      expect(await copy(adb)).toEqual({
        files: 0,
        error: "Ben's app storage was not read: Error: spawn tar ENOENT",
      });
    } finally {
      process.env.PATH = path;
    }
  });
  it("returns an error, and does not throw, when adb does not start", async () => {
    expect(await copy("/no/such/adb")).toEqual({
      files: 0,
      error: "Ben's app storage was not read: Error: spawn /no/such/adb ENOENT",
    });
  });
  it("returns an error, and still ends, when unpacking stops before adb has sent everything", async () => {
    const device = folder({ ...STORED, "big.bin": Buffer.alloc(8 * 1024 * 1024) });
    const missing = join(folder({}), "missing");
    expect(await copy(stubAdb(device), missing)).toEqual({
      files: 0,
      error: `Ben's app storage was not read: Error: ENOENT: no such file or directory, scandir '${missing}'`,
    });
  });
});

describe("secretsIn", () => {
  it("finds a key kept as hex text, a key kept as raw bytes and a photo slice, naming label and path", () => {
    const dir = folder({
      "app_data/justus.json": `{"shareKey":"${KEY}"}`,
      "app_data/corestore/db/000003.log": Buffer.concat([
        Buffer.from("head"),
        Buffer.from(KEY, "hex"),
      ]),
      "cache/photo": Buffer.concat([Buffer.from("head"), PHOTO, Buffer.from("tail")]),
    });
    const found = secretsIn(dir, [
      { label: "album key", hex: KEY.toUpperCase() },
      { label: "photo", bytes: PHOTO },
    ]);
    expect(found.sort()).toEqual([
      "album key: app_data/corestore/db/000003.log",
      "album key: app_data/justus.json",
      "photo: cache/photo",
    ]);
  });
  it("returns nothing when no file holds a secret", () => {
    const dir = folder(STORED);
    expect(
      secretsIn(dir, [
        { label: "album key", hex: KEY },
        { label: "photo", bytes: PHOTO },
      ]),
    ).toEqual([]);
  });
  it("skips a link that leads nowhere", () => {
    const dir = folder({ "a.txt": "x" });
    symlinkSync("/no/such/place", join(dir, "lib"));
    expect(secretsIn(dir, [{ label: "album key", hex: KEY }])).toEqual([]);
  });
  it("looks for a secret of 16 bytes", () => {
    const dir = folder({ a: PHOTO.subarray(0, 16) });
    expect(secretsIn(dir, [{ label: "slice", bytes: PHOTO.subarray(0, 16) }])).toEqual([
      "slice: a",
    ]);
  });
  it.each([
    ["15 bytes", { bytes: PHOTO.subarray(0, 15) }],
    ["15 bytes of hex", { hex: KEY.slice(0, 30) }],
    ["empty hex", { hex: "" }],
    ["empty bytes", { bytes: Buffer.alloc(0) }],
    ["nothing", {}],
    ["empty hex beside long bytes", { hex: "", bytes: PHOTO }],
  ])("refuses a secret of %s", (_name, secret) => {
    expect(() => secretsIn(folder(STORED), [{ label: "code", ...secret }])).toThrow(
      new Error("secret code is too short to look for"),
    );
  });
  it.each([
    ["a letter past f", `${KEY}zz`],
    ["an odd length", `${KEY}a`],
  ])("refuses hex with %s", (_name, hex) => {
    expect(() => secretsIn(folder(STORED), [{ label: "code", hex }])).toThrow(
      new Error("secret code is not hex"),
    );
  });
});
