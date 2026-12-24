/** The real worklet under Bare: an error that nothing catches ends it as before, and its line is in the logs after a restart. */
import { build } from "esbuild";
import { spawn, type ChildProcess } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, afterEach, beforeAll, expect, test } from "vite-plus/test";
import { workletBuildOptions } from "../scripts/build.ts";

const root = fileURLToPath(new URL("..", import.meta.url));
const bare: string = createRequire(import.meta.url)("bare-runtime")();
/** Inside the package, so that Bare finds the modules left out of the bundle. */
const failing = join(root, "dist/uncaught.gen.js");
const worklet = join(root, "dist/uncaught-restart.gen.js");
const folders: string[] = [];
const children: ChildProcess[] = [];

interface RunOptions {
  bundle: string;
  folder: string;
  end?: string;
}

function start(options: RunOptions) {
  const { bundle, folder, end } = options;
  const child = spawn(bare, [
    bundle,
    "mode=dev",
    "seed=off",
    "port=0",
    "bootstrap=127.0.0.1:1",
    `storage=${join(folder, "storage")}`,
    `cache=${join(folder, "cache")}`,
    `end=${end}`,
  ]);
  children.push(child);
  let said = "";
  child.stdout.on("data", (text) => (said += text));
  child.stderr.on("data", (text) => (said += text));
  return { child, said: () => said };
}

async function endWith(end: string) {
  const folder = mkdtempSync(join(tmpdir(), "justus-uncaught-"));
  folders.push(folder);
  const { child, said } = start({ bundle: failing, folder, end });
  const signal = await new Promise((resolve) => child.on("close", (_code, name) => resolve(name)));
  return { folder, signal, said: said() };
}

async function logsAfterRestart(folder: string): Promise<string[]> {
  const { said } = start({ bundle: worklet, folder });
  await expect.poll(said, { timeout: 20_000 }).toMatch(/worklet ready at http/);
  const origin = /worklet ready at (http:\S+)/.exec(said())?.[1];
  const logs = await fetch(`${origin}/__logs?format=text`);
  return (await logs.text()).split("\n");
}

beforeAll(async () => {
  const bundles = [
    workletBuildOptions("test/bare/uncaught.ts", { outfile: failing }),
    workletBuildOptions(undefined, { outfile: worklet }),
  ];
  await Promise.all(
    bundles.map((options) => build({ ...options, absWorkingDir: root, logLevel: "warning" })),
  );
});
afterEach(() => {
  for (const child of children.splice(0)) child.kill("SIGKILL");
  for (const folder of folders.splice(0)) rmSync(folder, { recursive: true, force: true });
});
afterAll(() => {
  for (const file of [failing, worklet]) rmSync(file, { force: true });
});

test.each([
  ["exception", "uncaughtException", "Uncaught Error: ENOENT"],
  ["rejection", "unhandledRejection", "Uncaught (in promise) Error: ENOENT"],
])("an uncaught %s aborts and leaves its line", { timeout: 60_000 }, async (end, event, words) => {
  const ended = await endWith(end);
  expect(ended.signal).toBe("SIGABRT");
  expect(ended.said).toContain(words);
  const lines = await logsAfterRestart(ended.folder);
  const found = lines.filter((line) => line.includes("the app ended"));
  expect(found).toHaveLength(1);
  expect(found[0]).toContain(
    `ERROR (backend) [justus] the app ended: ${event} Error ENOENT at failToOpenPhoto`,
  );
  expect(found[0]).not.toMatch(/Kari|beach|photos/);
});

test("it aborts the same when the line cannot be written", { timeout: 60_000 }, async () => {
  const ended = await endWith("unwritable");
  expect(ended.signal).toBe("SIGABRT");
  expect(ended.said).toContain("Uncaught Error: ENOENT");
});
