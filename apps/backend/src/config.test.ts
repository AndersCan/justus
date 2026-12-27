import { afterEach, describe, expect, it, vi } from "vite-plus/test";
import { resolveJustusConfig } from "./config";

// The Bare addons do not load under Node; stand in for the framework's parsing.
vi.mock("@ekrooh/bare/runtime", () => ({
  resolveCliConfig: () => ({}),
  resolveWorkletConfig: () => {
    const argv = (globalThis as { Bare?: { argv?: string[] } }).Bare?.argv ?? [];
    return { deviceMode: !argv.includes("mode=dev") };
  },
}));

function startWith(argv: string[]) {
  (globalThis as { Bare?: unknown }).Bare = { argv };
  return resolveJustusConfig();
}

describe("network=unmetered start argument", () => {
  afterEach(() => {
    delete (globalThis as { Bare?: unknown }).Bare;
  });

  it("is read from a dev start", () => {
    expect(startWith(["mode=dev", "network=unmetered"]).unmetered).toBe(true);
  });

  it("is off when absent", () => {
    expect(startWith(["mode=dev"]).unmetered).toBe(false);
  });

  it("an unknown value keeps today's behaviour", () => {
    expect(startWith(["mode=dev", "network=wifi"]).unmetered).toBe(false);
    expect(startWith(["mode=dev", "network=unmetered=yes"]).unmetered).toBe(false);
  });

  it("is read from a desktop host start", () => {
    expect(startWith(["handoff=3", "auth=on", "network=unmetered"]).unmetered).toBe(true);
  });

  it("is ignored by a phone's positional start arguments", () => {
    expect(startWith(["/assets", "/storage", "/cache", "network=unmetered"]).unmetered).toBe(false);
  });
});
