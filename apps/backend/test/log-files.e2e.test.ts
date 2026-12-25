/** The log files on disk: what a start reads, what Download gives and what Clear removes. */
import fs from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, expect, test } from "vite-plus/test";
import { createLogCollector, SAVED_LOGS_DIR } from "../src/log-collector.ts";

let dir = "";
beforeEach(() => {
  dir = fs.mkdtempSync(path.join(tmpdir(), "justus-logs-"));
});
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

function line(seq: number, message: string, more: object = {}): string {
  const entry = { seq, ts: 1000, level: "info", source: "backend", message, ...more };
  return `${JSON.stringify(entry)}\n`;
}

function put(time: number, text: string): void {
  fs.writeFileSync(path.join(dir, `justus-log-${time}.jsonl`), text);
}

function start(options: { maxEntries?: number } = {}) {
  const collector = createLogCollector({
    dir,
    fs: fs as never,
    path,
    now: () => Date.UTC(2026, 11, 24, 20, 15, 3),
    targetConsole: { log() {}, info() {}, warn() {}, error() {}, debug() {} },
    ...options,
  });
  collector.start();
  return collector;
}

function putThreeFiles(): void {
  put(1, line(1, "first") + line(2, "slow", { level: "warn", source: "web" }));
  put(2, line(3, "broke", { level: "error" }));
  put(3, line(4, "last"));
}

const saved = (name: string) => fs.readFileSync(path.join(dir, SAVED_LOGS_DIR, name), "utf8");
const messages = (text: string) =>
  text
    .trimEnd()
    .split("\n")
    .map((row) => row.split(") ")[1]);

test("a damaged line and a file that cannot be read leave the others", async () => {
  put(
    1,
    `${line(1, "first")}{"seq":2,"mess\n\nnull\n{"seq":9}\n{"seq":9,"ts":1e300,"message":"no such time"}\n{"seq":9,"ts":1000,"source":"backend","message":"no level"}\n${line(3, "third")}`,
  );
  fs.mkdirSync(path.join(dir, "justus-log-2.jsonl"));
  put(3, line(4, "last"));
  const collector = start();
  expect(collector.view().map((entry) => entry.message)).toEqual(["first", "third", "last"]);
  expect(collector.append({ source: "backend", message: "new" }).seq).toBe(5);
  expect(messages(saved(await collector.save()))).toEqual(["first", "third", "last", "new"]);
  expect(messages(collector.query({ format: "text" }).body)).toHaveLength(4);
});

test("the next line after a start is kept when the last one was cut off", async () => {
  put(1, `${line(1, "first")}{"seq":2,"mess`);
  const collector = start();
  collector.append({ source: "backend", message: "new" });
  expect(messages(saved(await collector.save()))).toEqual(["first", "new"]);
});

test("the next line after a start goes to the newest file", () => {
  putThreeFiles();
  start().append({ source: "backend", message: "new" });
  expect(fs.readdirSync(dir)).toHaveLength(3);
  expect(fs.readFileSync(path.join(dir, "justus-log-3.jsonl"), "utf8")).toContain("new");
});

test("saving gives every line of every file, also those that no longer fit in memory", async () => {
  putThreeFiles();
  const collector = start({ maxEntries: 1 });
  expect(collector.view().map((entry) => entry.message)).toEqual(["last"]);
  const name = await collector.save();
  expect(name).toBe("justus-logs-2026-12-24-20-15-03.txt");
  expect(saved(name)).toBe(
    [
      "1970-01-01T00:00:01.000Z INFO (backend) first",
      "1970-01-01T00:00:01.000Z WARN (web) slow",
      "1970-01-01T00:00:01.000Z ERROR (backend) broke",
      "1970-01-01T00:00:01.000Z INFO (backend) last\n",
    ].join("\n"),
  );
  expect(messages(saved(await collector.save({ level: "warn" })))).toEqual(["slow", "broke"]);
  expect(messages(saved(await collector.save({ sources: ["web"] })))).toEqual(["slow"]);
});

test("two saves at once give one whole file, and the next start removes it", async () => {
  putThreeFiles();
  const collector = start();
  const names = await Promise.all([collector.save(), collector.save()]);
  expect(fs.readdirSync(path.join(dir, SAVED_LOGS_DIR))).toEqual([names[1]]);
  expect(messages(saved(names[1]))).toHaveLength(4);
  start();
  expect(fs.readdirSync(path.join(dir, SAVED_LOGS_DIR))).toEqual([]);
});

test("a start deletes the oldest files, but not the one with the last error that ended the app", async () => {
  const ended = "[justus] the app ended: uncaughtException Error";
  for (let time = 100; time < 116; time++) put(time, line(time, `line ${time}`));
  put(101, line(101, `${ended} EFIRST`));
  put(103, line(102, "just before") + line(103, `${ended} ESECOND`));
  const collector = start();
  collector.append({ source: "backend", message: "new" });

  const newest = [106, 107, 108, 109, 110, 111, 112, 113, 114, 115];
  expect(fs.readdirSync(dir).sort()).toEqual(
    [103, ...newest].map((time) => `justus-log-${time}.jsonl`),
  );
  const kept = ["just before", `${ended} ESECOND`, ...newest.map((time) => `line ${time}`), "new"];
  expect(messages(saved(await collector.save()))).toEqual(kept);
  expect(
    start()
      .view()
      .map((entry) => entry.message),
  ).toEqual(kept);
});

test("a start goes on when an old file cannot be deleted", () => {
  fs.mkdirSync(path.join(dir, "justus-log-100.jsonl"));
  for (let time = 101; time < 112; time++) put(time, line(time, `line ${time}`));
  start().append({ source: "backend", message: "new" });
  expect(fs.readdirSync(dir).sort()).toEqual(
    [100, 102, 103, 104, 105, 106, 107, 108, 109, 110, 111].map(
      (time) => `justus-log-${time}.jsonl`,
    ),
  );
  const kept = line(111, "line 111");
  const added = line(112, "new", { ts: Date.UTC(2026, 11, 24, 20, 15, 3) });
  // The line break between them is for a last write that was cut off.
  expect(fs.readFileSync(path.join(dir, "justus-log-111.jsonl"), "utf8")).toBe(`${kept}\n${added}`);
});

test("clear says so when a file cannot be deleted, and removes the others", () => {
  putThreeFiles();
  fs.mkdirSync(path.join(dir, "justus-log-2000.jsonl"));
  const collector = start();
  expect(() => collector.clear()).toThrow("could not be deleted: 1");
  expect(fs.readdirSync(dir)).toEqual(["justus-log-2000.jsonl"]);
  expect(collector.view()).toEqual([]);
});

test("clear removes every log file and the saved one, and nothing else", async () => {
  putThreeFiles();
  fs.writeFileSync(path.join(dir, "other.jsonl"), "keep");
  const collector = start();
  await collector.save();
  expect(collector.clear()).toBe(4);
  expect(fs.readdirSync(dir).sort()).toEqual(["other.jsonl", SAVED_LOGS_DIR]);
  expect(fs.readdirSync(path.join(dir, SAVED_LOGS_DIR))).toEqual([]);
  expect(start().view()).toEqual([]);
  collector.append({ source: "backend", message: "after" });
  expect(
    start()
      .view()
      .map((entry) => entry.message),
  ).toEqual(["after"]);
});
