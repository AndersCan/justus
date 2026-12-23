// @vitest-environment happy-dom
import { afterEach, describe, expect, test, vi } from "vite-plus/test";
import type { SharedBatch } from "@justus/core";
import { copy } from "../copy/copy";

const list = vi.fn();
const toast = vi.hoisted(() => vi.fn());
vi.mock("./toast", () => ({ toast }));
vi.mock("../gateway", () => ({ gateway: { sharedIn: { list: () => list() } } }));

const batch = (id: string): SharedBatch => ({
  id,
  receivedAt: "2026-11-17T21:30:00.000Z",
  photos: [],
});
const tick = () => new Promise((r) => setTimeout(r, 0));

const added: EventListener[] = [];

async function load() {
  vi.resetModules();
  const add = window.addEventListener.bind(window);
  vi.spyOn(window, "addEventListener").mockImplementation(((type: string, fn: EventListener) => {
    if (type === "justus:shared") added.push(fn);
    add(type, fn);
  }) as never);
  return (await import("./shared-in")).listenForSharedPhotos;
}

afterEach(() => {
  for (const fn of added.splice(0)) window.removeEventListener("justus:shared", fn);
  list.mockReset();
  vi.restoreAllMocks();
});

describe("listenForSharedPhotos", () => {
  test("lists once at start and delivers the list", async () => {
    list.mockResolvedValue([null, { batches: [batch("a"), batch("b")] }]);
    const got: string[][] = [];
    (await load())((bs) => got.push(bs.map((b) => b.id)));
    await tick();
    expect(list).toHaveBeenCalledTimes(1);
    expect(got).toEqual([["a", "b"]]);
  });

  test("a nudge after the list finished lists again, and an empty list is delivered", async () => {
    list.mockResolvedValue([null, { batches: [] }]);
    const got: number[] = [];
    (await load())((bs) => got.push(bs.length));
    await tick();
    window.dispatchEvent(new CustomEvent("justus:shared"));
    await tick();
    expect(list).toHaveBeenCalledTimes(2);
    expect(got).toEqual([0, 0]);
  });

  test("nudges during an in-flight list run exactly one more list, never in parallel", async () => {
    let release: (v: unknown) => void = () => {};
    let active = 0;
    let peak = 0;
    list.mockImplementation(async () => {
      active++;
      peak = Math.max(peak, active);
      await new Promise((r) => (release = r));
      active--;
      return [null, { batches: [] }];
    });
    (await load())(() => {});
    await tick();
    window.dispatchEvent(new CustomEvent("justus:shared"));
    window.dispatchEvent(new CustomEvent("justus:shared"));
    release(null);
    await tick();
    release(null);
    await tick();
    expect(list).toHaveBeenCalledTimes(2);
    expect(peak).toBe(1);
  });

  test("a batch that left photos out is toasted once, when it first arrives", async () => {
    toast.mockClear();
    list.mockResolvedValue([null, { batches: [{ ...batch("a"), skipped: 2 }, batch("b")] }]);
    (await load())(() => {});
    await tick();
    window.dispatchEvent(new Event("justus:shared"));
    await tick();
    expect(list).toHaveBeenCalledTimes(2);
    expect(toast).toHaveBeenCalledTimes(1);
    expect(toast).toHaveBeenCalledWith(copy("add_photos.photos_couldn_t_be_added", { failed: 2 }));
  });

  test("a batch with nothing left out is not toasted", async () => {
    toast.mockClear();
    list.mockResolvedValue([null, { batches: [batch("a")] }]);
    (await load())(() => {});
    await tick();
    expect(toast).not.toHaveBeenCalled();
  });

  test("a list error delivers nothing and warns", async () => {
    list.mockResolvedValue([new Error("boom"), null]);
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const got: string[][] = [];
    (await load())((bs) => got.push(bs.map((b) => b.id)));
    await tick();
    expect(got).toEqual([]);
    expect(warn).toHaveBeenCalledWith("justus:share-in.list-failed", "boom");
  });

  test("a nudge during a failed list still runs one more list", async () => {
    let release: (v: unknown) => void = () => {};
    list.mockImplementationOnce(async () => {
      await new Promise((r) => (release = r));
      return [new Error("timeout"), null];
    });
    list.mockResolvedValue([null, { batches: [batch("late")] }]);
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const got: string[][] = [];
    (await load())((bs) => got.push(bs.map((b) => b.id)));
    await tick();
    window.dispatchEvent(new CustomEvent("justus:shared"));
    release(null);
    await tick();
    expect(list).toHaveBeenCalledTimes(2);
    expect(got).toEqual([["late"]]);
  });
});
