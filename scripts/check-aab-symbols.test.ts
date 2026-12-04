import { expect, test } from "vite-plus/test";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { crc32 } from "node:zlib";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { tmpdir } from "node:os";

const script = join(import.meta.dirname, "check-aab-symbols.sh");
const hasUnzip = spawnSync("unzip", ["-v"]).status === 0;

// Minimal zip writer (stored entries only).
function zip(entries: Record<string, string>): Buffer {
  const locals: Buffer[] = [];
  const centrals: Buffer[] = [];
  let offset = 0;
  for (const [name, contents] of Object.entries(entries)) {
    const nameBuf = Buffer.from(name);
    const bytes = Buffer.from(contents);
    const crc = crc32(bytes);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(bytes.length, 18);
    local.writeUInt32LE(bytes.length, 22);
    local.writeUInt16LE(nameBuf.length, 26);
    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt32LE(crc, 16);
    central.writeUInt32LE(bytes.length, 20);
    central.writeUInt32LE(bytes.length, 24);
    central.writeUInt16LE(nameBuf.length, 28);
    central.writeUInt32LE(offset, 42);
    locals.push(local, nameBuf, bytes);
    centrals.push(central, nameBuf);
    offset += 30 + nameBuf.length + bytes.length;
  }
  const centralBuf = Buffer.concat(centrals);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(Object.keys(entries).length, 8);
  end.writeUInt16LE(Object.keys(entries).length, 10);
  end.writeUInt32LE(centralBuf.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, centralBuf, end]);
}

interface RunOptions {
  entries?: Record<string, string>;
  archive?: Buffer;
  mapping?: string;
}

// Runs the script in a fresh directory with relative paths, so messages are exact.
function run(options: RunOptions) {
  const dir = mkdtempSync(join(tmpdir(), "aab-symbols-"));
  writeFileSync(join(dir, "app.aab"), options.archive ?? zip(options.entries ?? {}));
  if (options.mapping !== undefined) writeFileSync(join(dir, "mapping.txt"), options.mapping);
  return spawnSync("bash", [script, "app.aab", "mapping.txt"], { cwd: dir, encoding: "utf8" });
}

const armSym = "BUNDLE-METADATA/com.android.tools.build.debugsymbols/arm64-v8a/liba.so.sym";
const x86Sym = "BUNDLE-METADATA/com.android.tools.build.debugsymbols/x86_64/liba.so.sym";
const mapping = "obfuscated -> real\n";

test.skipIf(!hasUnzip)("passes when mapping and arm64-v8a symbols are present", () => {
  const result = run({ entries: { [armSym]: "symbols" }, mapping });
  expect({ status: result.status, stdout: result.stdout, stderr: result.stderr }).toEqual({
    status: 0,
    stdout: "mapping.txt 19 bytes; 1 arm64-v8a .sym files\n",
    stderr: "",
  });
});

test.skipIf(!hasUnzip)("fails when mapping.txt is empty", () => {
  const result = run({ entries: { [armSym]: "symbols" }, mapping: "" });
  expect({ status: result.status, stderr: result.stderr }).toEqual({
    status: 1,
    stderr: "mapping.txt missing or empty at mapping.txt: is minifyEnabled on?\n",
  });
});

test("fails when mapping.txt does not exist", () => {
  const result = run({ entries: { [armSym]: "symbols" } });
  expect({ status: result.status, stderr: result.stderr }).toEqual({
    status: 1,
    stderr: "mapping.txt missing or empty at mapping.txt: is minifyEnabled on?\n",
  });
});

test.skipIf(!hasUnzip)("fails when the bundle is not a zip archive", () => {
  const result = run({ archive: Buffer.from("not a zip"), mapping });
  expect(result.status).not.toBe(0);
  expect(result.stdout).toBe("");
});

test.skipIf(!hasUnzip)("fails when the bundle has no .sym files", () => {
  const result = run({ entries: { "base/lib/arm64-v8a/liba.so": "so" }, mapping });
  expect({ status: result.status, stderr: result.stderr }).toEqual({
    status: 1,
    stderr: "no native debug symbols for arm64-v8a in app.aab: is debugSymbolLevel set?\n",
  });
});

test.skipIf(!hasUnzip)("fails when symbols exist only for x86_64", () => {
  const result = run({ entries: { [x86Sym]: "symbols" }, mapping });
  expect({ status: result.status, stderr: result.stderr }).toEqual({
    status: 1,
    stderr: "no native debug symbols for arm64-v8a in app.aab: is debugSymbolLevel set?\n",
  });
});

test("the build lane runs the symbols check on the bundle and mapping", () => {
  const fastfile = readFileSync("apps/android/fastlane/Fastfile", "utf8");
  const build = fastfile.slice(
    fastfile.indexOf("lane :build do"),
    fastfile.indexOf('desc "Write the release note'),
  );
  const call = build.split("\n").filter((line) => line.includes("check-aab-symbols.sh"));
  expect(call).toEqual([
    '    sh(File.expand_path("../../../scripts/check-aab-symbols.sh", __dir__), File.expand_path("../#{AAB}", __dir__), File.expand_path("../#{MAPPING}", __dir__))',
  ]);
});
