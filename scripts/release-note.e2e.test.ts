import { spawnSync } from "node:child_process";
import { expect, test } from "vite-plus/test";

test("the script fails for a version with no changelog section and rejects a bad version", () => {
  const ok = spawnSync("node", ["scripts/release-note.mjs", "0.0.1"], { encoding: "utf8" });
  const bad = spawnSync("node", ["scripts/release-note.mjs", "oops"], { encoding: "utf8" });
  expect({ status: ok.status, stderr: ok.stderr, badStatus: bad.status }).toEqual({
    status: 1,
    stderr: 'No "## 0.0.1" section in apps/android/CHANGELOG.md; run bumpy version first.\n',
    badStatus: 2,
  });
});
