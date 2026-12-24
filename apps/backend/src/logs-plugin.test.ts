import { describe, expect, test } from "vite-plus/test";
import { createLogCollector, type LogCollector } from "./log-collector";
import { createLogsPlugin, LOGS_VIEW_MAX_BYTES } from "./logs-plugin";
import { uncaughtLine } from "./uncaught-log";

function makeCollector(): LogCollector {
  const c = createLogCollector({ now: () => 1_000 });
  c.append({ level: "debug", source: "backend", message: "boot" });
  c.append({ level: "info", source: "backend", message: "ready" });
  c.append({ level: "warn", source: "web", message: "slow render" });
  c.append({ level: "error", source: "web", message: "oops" });
  return c;
}

function invoke(
  plugin: ReturnType<typeof createLogsPlugin>,
  event: string,
  args: Record<string, unknown>,
) {
  const adapter = plugin.runtimes.bare;
  if (!adapter?.invoke) throw new Error("no invoke adapter");
  return adapter.invoke(event, args, { runtime: "bare", payload: new Uint8Array() });
}

describe("logs-plugin", () => {
  test("view returns all entries by default", async () => {
    const collector = makeCollector();
    const plugin = createLogsPlugin({ collector });
    const [err, res] = await invoke(plugin, "logs.view", {});
    expect(err).toBeNull();
    expect(res).not.toBeNull();
    expect((res as { entries: unknown[] }).entries).toHaveLength(4);
  });

  test("view filters by minimum level", async () => {
    const collector = makeCollector();
    const plugin = createLogsPlugin({ collector });
    const [err, res] = await invoke(plugin, "logs.view", { level: "warn" });
    expect(err).toBeNull();
    const entries = (res as { entries: { level: string }[] }).entries;
    expect(entries).toHaveLength(2);
    expect(entries.every((e) => e.level === "warn" || e.level === "error")).toBe(true);
  });

  test("view filters by source", async () => {
    const collector = makeCollector();
    const plugin = createLogsPlugin({ collector });
    const [err, res] = await invoke(plugin, "logs.view", { sources: ["web"] });
    expect(err).toBeNull();
    const entries = (res as { entries: { source: string }[] }).entries;
    expect(entries).toHaveLength(2);
    expect(entries.every((e) => e.source === "web")).toBe(true);
  });

  test("view honors tail", async () => {
    const collector = makeCollector();
    const plugin = createLogsPlugin({ collector });
    const [err, res] = await invoke(plugin, "logs.view", { tail: 1 });
    expect(err).toBeNull();
    const entries = (res as { entries: unknown[] }).entries;
    expect(entries).toHaveLength(1);
  });

  test("view keeps the response within the framed header limit, newest first", async () => {
    const collector = createLogCollector({ now: () => 1_000, maxEntries: 1000 });
    const long = "x".repeat(300);
    for (let i = 0; i < 500; i++) collector.append({ source: "web", message: `${i} ${long}` });
    const plugin = createLogsPlugin({ collector });
    const [error, response] = await invoke(plugin, "logs.view", { tail: 500 });
    expect(error).toBeNull();
    expect(Buffer.byteLength(JSON.stringify(response), "utf8")).toBeLessThanOrEqual(65535);
    const seqs = (response as { entries: { seq: number }[] }).entries.map((entry) => entry.seq);
    expect(seqs.length).toBeGreaterThan(0);
    expect(seqs.at(-1)).toBe(500);
    expect(seqs).toEqual(
      Array.from({ length: seqs.length }, (_, index) => 500 - seqs.length + 1 + index),
    );
  });

  test("view cuts an oversized newest message and still returns the rest of the log", async () => {
    const collector = createLogCollector({ now: () => 1_000, maxEntries: 1000 });
    for (let i = 0; i < 499; i++) collector.append({ source: "web", message: `line ${i}` });
    collector.append({ source: "web", message: "y".repeat(60 * 1024) });
    const plugin = createLogsPlugin({ collector });
    const [error, response] = await invoke(plugin, "logs.view", { tail: 500 });
    expect(error).toBeNull();
    expect(Buffer.byteLength(JSON.stringify(response), "utf8")).toBeLessThanOrEqual(65535);
    const entries = (response as { entries: { seq: number; message: string }[] }).entries;
    expect(entries.length).toBeGreaterThan(1);
    const newest = entries.at(-1);
    expect(newest?.seq).toBe(500);
    expect(newest?.message.endsWith("\u2026")).toBe(true);
    expect(Buffer.byteLength(newest?.message ?? "", "utf8")).toBeLessThanOrEqual(12 * 1024);
    expect(entries.at(-2)?.message).toBe("line 498");
  });

  test("view cuts an oversized middle message and keeps the entries after it", async () => {
    const collector = createLogCollector({ now: () => 1_000, maxEntries: 1000 });
    collector.append({ source: "web", message: "before" });
    collector.append({ source: "web", message: "z".repeat(60 * 1024) });
    collector.append({ source: "web", message: "after" });
    const plugin = createLogsPlugin({ collector });
    const [error, response] = await invoke(plugin, "logs.view", {});
    expect(error).toBeNull();
    const entries = (response as { entries: { message: string }[] }).entries;
    expect(entries.map((entry) => entry.message.slice(0, 5))).toEqual(["befor", "zzzzz", "after"]);
    expect(entries[1]?.message.endsWith("\u2026")).toBe(true);
    expect(entries[2]?.message).toBe("after");
  });

  test("view cuts non-ASCII messages on whole characters within the byte limit", async () => {
    const collector = createLogCollector({ now: () => 1_000, maxEntries: 1000 });
    collector.append({ source: "web", message: "ok" });
    collector.append({ source: "web", message: "日本語🙂".repeat(8 * 1024) });
    const plugin = createLogsPlugin({ collector });
    const [error, response] = await invoke(plugin, "logs.view", {});
    expect(error).toBeNull();
    expect(Buffer.byteLength(JSON.stringify(response), "utf8")).toBeLessThanOrEqual(65535);
    const entries = (response as { entries: { message: string }[] }).entries;
    const cut = entries.at(-1)?.message ?? "";
    expect(cut.endsWith("\u2026")).toBe(true);
    expect(cut).not.toContain("\uFFFD");
    expect(Buffer.byteLength(cut, "utf8")).toBeLessThanOrEqual(12 * 1024);
    expect(entries[0]?.message).toBe("ok");
  });

  test("view caps tail at the max entry count", async () => {
    const collector = createLogCollector({ now: () => 1_000, maxEntries: 1000 });
    for (let i = 0; i < 600; i++) collector.append({ source: "web", message: "ok" });
    const plugin = createLogsPlugin({ collector });
    const [, response] = await invoke(plugin, "logs.view", { tail: 1000 });
    expect((response as { entries: unknown[] }).entries).toHaveLength(500);
  });

  test("clear empties the ring buffer and reports the count", async () => {
    const collector = makeCollector();
    const plugin = createLogsPlugin({ collector });
    const [err, res] = await invoke(plugin, "logs.clear", {});
    expect(err).toBeNull();
    expect((res as { cleared: number }).cleared).toBe(4);
    const [, after] = await invoke(plugin, "logs.view", {});
    expect((after as { entries: unknown[] }).entries).toHaveLength(0);
  });

  test("manifest advertises the logs capability and events", () => {
    const plugin = createLogsPlugin({ collector: makeCollector() });
    expect(plugin.id).toBe("justus.logs");
    expect(plugin.capabilities).toContain("logs");
    expect(plugin.events).toContain("logs.view");
    expect(plugin.events).toContain("logs.clear");
  });
});

test("the error that ended the app stays when newer lines fill the view", async () => {
  const collector = createLogCollector({ now: () => 1_000 });
  const ended = uncaughtLine("unhandledRejection", new TypeError());
  collector.append({ level: "error", source: "backend", message: ended });
  for (let i = 0; i < 1001; i++) {
    collector.append({ source: "backend", message: `${i} ${"x".repeat(300)}` });
  }
  const [, res] = await invoke(createLogsPlugin({ collector }), "logs.view", {});
  const { entries } = res as { entries: { message: string }[] };
  expect(entries[0].message).toBe(ended);
  expect(entries.at(-1)?.message).toMatch(/^1000 /);
  expect(Buffer.byteLength(JSON.stringify(entries))).toBeLessThanOrEqual(LOGS_VIEW_MAX_BYTES);
});
