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

  it("is read from a labeled non-dev start (run.sh form)", () => {
    expect(
      startWith([
        "host=127.0.0.1",
        "port=8788",
        "webassets=/assets",
        "storage=/storage",
        "cache=/cache",
        "network=unmetered",
      ]).unmetered,
    ).toBe(true);
  });

  it("is read from a dev start with seed and labeled paths (e2e server form)", () => {
    expect(
      startWith([
        "mode=dev",
        "seed=off",
        "webassets=/assets",
        "storage=/s",
        "cache=/c",
        "network=unmetered",
      ]).unmetered,
    ).toBe(true);
  });

  it("is ignored by a phone's positional start arguments", () => {
    expect(startWith(["/assets", "/storage", "/cache"]).unmetered).toBe(false);
    expect(startWith(["/assets", "/storage/network=unmetered", "/cache"]).unmetered).toBe(false);
  });
});

describe("bootstrap start argument", () => {
  afterEach(() => {
    delete (globalThis as { Bare?: unknown }).Bare;
  });

  it("is read from a dev start and a desktop host start, not on a phone", () => {
    const only = "bootstrap=127.0.0.1:1";
    expect(startWith(["mode=dev", only]).bootstrap).toEqual(["127.0.0.1:1"]);
    expect(startWith(["handoff=3", "auth=on", only]).bootstrap).toEqual(["127.0.0.1:1"]);
    expect(startWith(["handoff=3", "auth=on"]).bootstrap).toBeUndefined();
    expect(startWith(["/assets", "/storage", only]).bootstrap).toBeUndefined();
  });
});

describe("device=phone start argument", () => {
  afterEach(() => {
    delete (globalThis as { Bare?: unknown }).Bare;
  });

  it("counts in a dev start only", () => {
    expect(startWith(["mode=dev", "device=phone"]).isPhone).toBe(true);
    expect(startWith(["mode=dev"]).isPhone).toBe(false);
    expect(startWith(["handoff=3", "auth=on", "device=phone"]).isPhone).toBeUndefined();
  });
});

describe("slowlink= start argument", () => {
  afterEach(() => {
    Reflect.deleteProperty(globalThis, "Bare");
  });

  it("is read from a dev start as kbit/s", () => {
    expect(startWith(["mode=dev", "slowlink=1024"]).slowLinkKbps).toBe(1024);
  });

  it("an invalid value is ignored with a message", () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    expect(startWith(["mode=dev", "slowlink=0"]).slowLinkKbps).toBeUndefined();
    expect(error).toHaveBeenCalledWith("slowlink=0 ignored: not a whole number >= 1");
    error.mockRestore();
  });
});
