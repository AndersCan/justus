import { describe, expect, test } from "vite-plus/test";
import { createLogCollector, type ConsoleLike, type FsLike, type LogEntry } from "./log-collector";
import { uncaughtLine } from "./uncaught-log";

/** In-memory fs implementing the FsLike surface, for fast persistence tests. */
function memFs(): FsLike & { files: Map<string, string>; writes: number } {
  const files = new Map<string, string>();
  let writes = 0;
  const api = {
    files,
    get writes() {
      return writes;
    },
    mkdirSync() {},
    appendFileSync(p: string, data: string | Uint8Array) {
      writes += 1;
      const s = typeof data === "string" ? data : Buffer.from(data).toString("utf8");
      files.set(p, (files.get(p) ?? "") + s);
    },
    readFileSync(p: string) {
      return files.get(p) ?? "";
    },
    readdirSync() {
      return [...files.keys()].map((k) => k.slice(k.lastIndexOf("/") + 1)).sort();
    },
    statSync(p: string) {
      return { size: (files.get(p) ?? "").length };
    },
    unlinkSync(p: string) {
      files.delete(p);
    },
  };
  return api as FsLike & { files: Map<string, string>; writes: number };
}

function memPath() {
  return { join: (...parts: string[]) => parts.join("/") };
}

describe("log-collector", () => {
  test("ring buffer caps at maxEntries and drops the oldest", () => {
    const c = createLogCollector({ maxEntries: 3, now: () => 1000 });
    c.append({ source: "backend", message: "a" });
    c.append({ source: "backend", message: "b" });
    c.append({ source: "backend", message: "c" });
    c.append({ source: "backend", message: "d" });
    const rows = c.entries();
    expect(rows.map((e) => e.message)).toEqual(["b", "c", "d"]);
    expect(rows[0].seq).toBe(2);
  });

  test("query defaults to jsonl and supports text/tail/level", () => {
    const c = createLogCollector({ now: () => 1000 });
    c.append({ level: "info", source: "backend", message: "one" });
    c.append({ level: "error", source: "backend", message: "two" });
    c.append({ level: "warn", source: "web", message: "three" });

    const jsonl = c.query();
    expect(jsonl.contentType).toBe("application/x-ndjson");
    expect(jsonl.body.split("\n")).toHaveLength(3);
    expect(JSON.parse(jsonl.body.split("\n")[1]).message).toBe("two");

    const text = c.query({ format: "text" });
    expect(text.contentType).toBe("text/plain; charset=utf-8");
    expect(text.body).toContain("ERROR (backend) two");

    const tail = c.query({ tail: 1 });
    expect(tail.body.split("\n")).toHaveLength(1);
    expect(tail.body).toContain("three");

    const onlyError = c.query({ level: "error" });
    expect(onlyError.body.split("\n")).toHaveLength(1);
    expect(onlyError.body).toContain("two");
  });

  test("ingestBatch accepts valid entries, drops invalid ones", () => {
    const c = createLogCollector({ now: () => 1000 });
    const res = c.ingestBatch([
      { source: "web", message: "hello" },
      { level: "warn", message: "careful" },
      { notMessage: true },
      "garbage",
    ]);
    expect(res.accepted).toBe(2);
    expect(res.dropped).toBe(2);
    const rows = c.entries();
    expect(rows.map((e) => e.message)).toEqual(["hello", "careful"]);
    expect(rows[1].level).toBe("warn");
  });

  test("ingestBatch rejects non-array, empty, and oversized batches", () => {
    const c = createLogCollector({ maxBatchBytes: 50, now: () => 1000 });
    expect(c.ingestBatch({ message: "x" }).error).toMatch(/array/);
    expect(c.ingestBatch([]).error).toMatch(/empty/);
    const big = c.ingestBatch([{ message: "x".repeat(60) }, { message: "y" }]);
    expect(big.error).toMatch(/size limit/);
    expect(big.dropped).toBe(2);
    expect(c.entries()).toHaveLength(0);
  });

  test("installConsoleCapture forwards to the real console and captures the line", () => {
    const calls: string[] = [];
    const mockConsole: ConsoleLike = {
      log: (...a: unknown[]) => calls.push(`log:${a.join(" ")}`),
      info: (...a: unknown[]) => calls.push(`info:${a.join(" ")}`),
      warn: (...a: unknown[]) => calls.push(`warn:${a.join(" ")}`),
      error: (...a: unknown[]) => calls.push(`error:${a.join(" ")}`),
      debug: (...a: unknown[]) => calls.push(`debug:${a.join(" ")}`),
    };
    const c = createLogCollector({ targetConsole: mockConsole, now: () => 1000 });
    expect(c.installConsoleCapture()).toBe(true);
    mockConsole.log("booted", { port: 8080 });
    mockConsole.error("oops", new Error("boom"));
    expect(calls[0]).toBe("log:booted [object Object]");
    expect(calls[1]).toBe("error:oops Error: boom");
    const rows = c.entries();
    expect(rows[0]).toMatchObject({
      level: "info",
      source: "backend",
      message: 'booted {"port":8080}',
    });
    expect(rows[1].level).toBe("error");
    expect(rows[1].message).toContain("boom");
  });

  test("console capture reports failure when the target console is unusable", () => {
    // A console whose methods can't be bound (e.g. a frozen/partial global)
    // must make install downgrade to passthrough rather than throw during boot.
    const broken = {} as unknown as ConsoleLike;
    const c = createLogCollector({ targetConsole: broken, now: () => 1000 });
    expect(c.installConsoleCapture()).toBe(false);
    expect(c.captureInstalled).toBe(false);
  });

  test("persists entries to a rotating JSONL and reloads them on start", () => {
    const fs = memFs();
    const dir = "/logs";
    const first = createLogCollector({
      dir,
      fs,
      path: memPath(),
      maxFileBytes: 40,
      now: () => 1000,
    });
    first.start();
    first.append({ source: "backend", message: "alpha" });
    first.append({ source: "backend", message: "beta" });
    first.append({ source: "backend", message: "gamma" });
    expect(fs.writes).toBeGreaterThan(1); // rotation kicked in under the cap

    // A fresh collector pointed at the same dir reloads history.
    const reloaded = createLogCollector({ dir, fs, path: memPath(), now: () => 2000 });
    reloaded.start();
    const rows = reloaded.entries().map((e: LogEntry) => e.message);
    expect(rows).toContain("alpha");
    expect(rows).toContain("gamma");
  });

  test("rotation accounts for UTF-8 byte length, not code units (issue #154)", () => {
    const fs = memFs();
    const dir = "/logs";
    // A multi-byte message: its JSON line is ~N code units but ~3N UTF-8 bytes.
    // With a cap between the two-entry code-unit total and the two-entry byte
    // total, code-unit accounting keeps both entries in one file while
    // byte-accurate accounting rotates after the second entry.
    const msg = "★".repeat(20);
    const line = JSON.stringify({ level: "info", source: "backend", message: msg }) + "\n";
    const codeUnitLen = line.length;
    const byteLen = Buffer.byteLength(line, "utf8");
    const cap = codeUnitLen + byteLen; // 2*codeUnitLen <= cap < 2*byteLen
    // Files are named by Date.now(); pin it to distinct ticks so the two
    // rotations produce two distinct files (otherwise they collide on one key).
    const realNow = Date.now;
    let t = 1000;
    Date.now = () => (t += 1);
    try {
      const c = createLogCollector({
        dir,
        fs,
        path: memPath(),
        maxFileBytes: cap,
        now: () => 1000,
      });
      c.start();
      c.append({ source: "backend", message: msg });
      c.append({ source: "backend", message: msg });
      // Fixed: the second entry's byte length pushes past the cap -> a 2nd file.
      expect(fs.files.size).toBe(2);
    } finally {
      Date.now = realNow;
    }
  });

  test("the next line is kept after a write that failed halfway", async () => {
    const disk = memFs();
    const collector = createLogCollector({ dir: "/logs", fs: disk, path: memPath() });
    collector.append({ source: "backend", message: "first" });
    const { appendFileSync } = disk;
    disk.appendFileSync = (file) => {
      appendFileSync(file, '{"seq":2,"mess');
      throw new Error("ENOSPC");
    };
    collector.append({ source: "backend", message: "lost" });
    disk.appendFileSync = appendFileSync;
    collector.append({ source: "backend", message: "new" });

    const texts: string[] = [];
    for await (const text of collector.textOfFiles()) texts.push(text);
    expect(texts.join("").match(/\) \w+/g)).toEqual([") first", ") new"]);
  });

  test("the last error that ended the app is still there after 1000 later lines and a restart", () => {
    const fs = memFs();
    const open = () => {
      const collector = createLogCollector({
        dir: "/logs",
        fs,
        path: memPath(),
        maxFileBytes: 20_000,
        now: () => 1000,
        targetConsole: { ...console },
      });
      collector.start();
      return collector;
    };
    const [first, second] = ["EFIRST", "ESECOND"].map((code) =>
      uncaughtLine("uncaughtException", Object.assign(new Error(), { code })),
    );
    const fill = (collector: ReturnType<typeof open>) => {
      for (let i = 0; i < 1001; i++) collector.append({ source: "backend", message: `line ${i}` });
    };
    open().append({ level: "error", source: "backend", message: first });
    const before = open();
    before.append({ level: "error", source: "backend", message: second });
    fill(before);
    const after = open();
    fill(after);

    for (const collector of [before, after, open()]) {
      const downloaded = collector.query({ format: "text" }).body.split("\n");
      expect(downloaded).toHaveLength(1001);
      expect(downloaded[0]).toContain("[justus] the app ended: uncaughtException Error ESECOND");
      expect(downloaded.join()).not.toContain("EFIRST");
      expect(collector.view({ level: "error" }).map((e) => e.message)).toEqual([second]);
      expect(collector.view({ tail: 2 }).map((e) => e.message)).toEqual([
        second,
        "line 999",
        "line 1000",
      ]);
      expect(collector.view({ sources: ["web"] })).toEqual([]);
    }
    after.clear();
    expect(after.view()).toEqual([]);
  });
});
