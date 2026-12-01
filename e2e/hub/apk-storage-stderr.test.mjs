import { chmodSync, mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { copyApkStorage, secretsIn } from "../device/apk-storage.mjs";
import { dirname, join } from "node:path";
import { expect, it } from "vite-plus/test";
import { tmpdir } from "node:os";

const PHOTO = Buffer.from(Array.from({ length: 256 }, (_, i) => (i * 7) % 256));

it("still copies what comes after a file that vanished while the app ran", async () => {
  const device = mkdtempSync(join(tmpdir(), "device-"));
  for (const [path, content] of Object.entries({
    "a/justus.json": "{}",
    "a/corestore/db/1.log": "x",
    "z/photo.bin": PHOTO,
  })) {
    mkdirSync(dirname(join(device, path)), { recursive: true });
    writeFileSync(join(device, path), content);
  }
  /**
   * As adb does: exec-out joins its arguments into one device command and sends that command's stderr down the same
   * stream as its stdout. The device tar here meets a file that vanished between listing and reading it.
   */
  const bin = mkdtempSync(join(tmpdir(), "adb-"));
  const adb = join(bin, "adb");
  mkdirSync(join(bin, "device"));
  writeFileSync(
    join(bin, "device", "tar"),
    `#!/bin/bash\nexec /bin/tar -b 1 -C ${device} -cf - a gone z\n`,
  );
  writeFileSync(adb, `#!/bin/bash\nshift 3\nPATH=${bin}/device:$PATH exec sh -c "$*" 2>&1\n`);
  chmodSync(join(bin, "device", "tar"), 0o755);
  chmodSync(adb, 0o755);
  const dir = mkdtempSync(join(tmpdir(), "copy-"));
  expect(await copyApkStorage({ adb, serial: "emu", app: "app.id", dir })).toEqual({
    files: 3,
    error: "",
  });
  expect(secretsIn(dir, [{ label: "photo", bytes: PHOTO }])).toEqual(["photo: z/photo.bin"]);
});
