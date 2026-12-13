import { spawnSync } from "node:child_process";
import {
  chmodSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test } from "vite-plus/test";

const scriptSource = join(process.cwd(), "apps/android/scripts/store-captures.sh");

// Runs the large-screen path with a stub adb and gradlew, in a copy of the app folder layout.
test("large-screen captures are numbered in store-listing.json order", () => {
  const root = mkdtempSync(join(tmpdir(), "store-captures-"));
  const android = join(root, "apps", "android");
  const bin = join(root, "bin");
  mkdirSync(join(android, "scripts"), { recursive: true });
  mkdirSync(bin);
  mkdirSync(join(android, "fastlane/metadata/android/en-US/images"), { recursive: true });
  writeFileSync(join(android, "scripts/store-captures.sh"), readFileSync(scriptSource, "utf8"));
  writeFileSync(join(android, "gradlew"), "#!/bin/sh\nexit 0\n");
  writeFileSync(
    join(bin, "adb"),
    [
      "#!/bin/sh",
      "shift 2",
      'case "$1" in',
      '  shell) if [ "$2" = am ]; then echo "OK (1 test)"; fi ;;',
      '  pull) mkdir -p "$3"; for n in album invite settings photo help; do touch "$3/$n.png"; done ;;',
      "esac",
      "",
    ].join("\n"),
  );
  chmodSync(join(android, "gradlew"), 0o755);
  chmodSync(join(bin, "adb"), 0o755);

  const result = spawnSync("bash", ["scripts/store-captures.sh", "emulator-5554", "seven"], {
    cwd: android,
    env: { ...process.env, PATH: `${bin}:${process.env.PATH}` },
    encoding: "utf8",
  });
  const imageSet = join(android, "fastlane/metadata/android/en-US/images/sevenInchScreenshots");
  expect({
    status: result.status,
    stderr: result.stderr,
    captures: readdirSync(join(android, "store-captures/sevenInchScreenshots")).sort(),
    listingSet: readdirSync(imageSet).sort(),
  }).toEqual({
    status: 0,
    stderr: "",
    captures: ["01_album.png", "02_photo.png", "03_invite.png", "04_settings.png", "05_help.png"],
    listingSet: ["01_album.png", "02_photo.png", "03_invite.png", "04_settings.png", "05_help.png"],
  });
});
