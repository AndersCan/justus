/** Versions up to 1.2.2 never deleted a log file, so the first start after an update must do with little memory however many there are. */
import { build } from "esbuild";
import { fileURLToPath } from "node:url";
import { Worker } from "node:worker_threads";
import { expect, test } from "vite-plus/test";

/** Starts a collector over 60 files of 1 MB, the largest a log file gets, and answers with what it kept. */
const START = `
  import { parentPort } from "node:worker_threads";
  import { createLogCollector } from "../src/log-collector.ts";

  const line = (seq, message) =>
    JSON.stringify({ seq, ts: 1000, level: "info", source: "backend", message }) + "\\n";
  const names = Array.from({ length: 60 }, (_, i) => "justus-log-" + (1000 + i) + ".jsonl");
  const PER_FILE = 7000;
  function textOf(name) {
    const file = names.indexOf(name);
    const lines = Array.from({ length: PER_FILE }, (_, i) => {
      const seq = file * PER_FILE + i + 1;
      return line(seq, seq === 1 ? "[justus] the app ended: uncaughtException Error" : "line " + seq + "x".repeat(70));
    });
    return lines.join("");
  }
  const fs = {
    mkdirSync() {},
    appendFileSync() {},
    unlinkSync() {},
    readdirSync: () => names,
    statSync: () => ({ size: 0 }),
    readFileSync: (path) => textOf(path.slice(1)),
  };
  const targetConsole = { log() {}, info() {}, warn() {}, error() {}, debug() {} };
  const collector = createLogCollector({ dir: "/", fs, path: { join: (dir, name) => dir + name }, targetConsole });
  collector.start();
  const rows = collector.view();
  parentPort.postMessage({ count: rows.length, first: rows[0].message, last: rows.at(-1).seq });
`;

test("60 MB of old log files start within 32 MB of memory", { timeout: 60_000 }, async () => {
  const { outputFiles } = await build({
    stdin: { contents: START, resolveDir: fileURLToPath(new URL(".", import.meta.url)) },
    bundle: true,
    platform: "node",
    format: "cjs",
    write: false,
  });
  const worker = new Worker(outputFiles[0].text, {
    eval: true,
    resourceLimits: { maxOldGenerationSizeMb: 32 },
  });
  const kept = await new Promise((resolve, reject) => {
    worker.once("message", resolve);
    worker.once("error", reject);
  });
  await worker.terminate();
  expect(kept).toEqual({
    count: 1001,
    first: "[justus] the app ended: uncaughtException Error",
    last: 420_000,
  });
});
