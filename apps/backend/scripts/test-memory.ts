// Measures what a 300 MB file costs in memory under Bare for each step that moves whole files
// (test/bare/memory.ts), and fails when one adds more than the bound. Linux only.
//
//   node scripts/test-memory.ts [step ...]
import { build } from "esbuild";
import { execFileSync } from "node:child_process";
import { createRequire } from "node:module";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { workletBuildOptions } from "./build.ts";

/**
 * What a step may add, whatever the file's size: 90 to 210 MB was measured for 100, 300 and 600 MB
 * files. About 100 MB of it is the storage engine's write buffers and about 50 MB is freed bytes the
 * JavaScript engine has not collected yet. Holding the file once would go over.
 */
const MAX_ADDED_MB = 280;
/** The first step writes the file the others read. */
const STEPS = ["write", "remove", "follow", "earlierAdmin", "handover"];

async function main(): Promise<number> {
  const bareExecutable = createRequire(import.meta.url)("bare-runtime")();
  const root = resolve(fileURLToPath(new URL("..", import.meta.url)));
  const scratch = mkdtempSync(join(tmpdir(), "justus-memory-"));
  const bundle = join(root, "dist", "test-memory.gen.js");
  const wanted = process.argv.slice(2);
  let over = 0;
  try {
    await build({
      ...workletBuildOptions("test/bare/memory.ts", { outfile: bundle }),
      logLevel: "warning",
    });
    for (const step of STEPS) {
      if (step !== "write" && wanted.length > 0 && !wanted.includes(step)) continue;
      const out = execFileSync(bareExecutable, [bundle, `dir=${scratch}`, `step=${step}`], {
        encoding: "utf8",
        timeout: 5 * 60_000,
      });
      const { added } = JSON.parse(out);
      const verdict = added <= MAX_ADDED_MB ? "ok  " : "OVER";
      if (added > MAX_ADDED_MB) over++;
      console.log(verdict, out.trim());
    }
  } finally {
    rmSync(scratch, { recursive: true, force: true });
    rmSync(bundle, { force: true });
  }
  return over === 0 ? 0 : 1;
}

process.exit(await main());
