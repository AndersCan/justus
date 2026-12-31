import { describe, it, expect } from "vite-plus/test";
import {
  buildOrchestratorPlan,
  DEFAULTS,
  dhtPortIn,
  parseArgs,
  REPO_ROOT,
} from "./orchestrator.ts";

describe("dhtPortIn", () => {
  it.each([
    { output: "local DHT bootstrap bound to 127.0.0.1:41567\n", port: 41567 },
    { output: "a warning\nlocal DHT bootstrap bound to 127.0.0.1:49737\n", port: 49737 },
    { output: "local DHT bootstrap bound to 127.0.0.1:41", port: undefined },
    { output: "", port: undefined },
  ])("reads $port", ({ output, port }) => {
    expect(dhtPortIn(output)).toBe(port);
  });
});

describe("parseArgs", () => {
  it("applies defaults", () => {
    const o = parseArgs([]);
    expect(o.count).toBe(2);
    expect(o.basePort).toBe(9000);
    expect(o.dhtPort).toBe(49737);
    expect(o.plan).toBeFalsy();
  });

  it("reads --count / --base-port / --dht-port / --plan", () => {
    const o = parseArgs(["--count", "3", "--base-port", "9100", "--dht-port", "51000", "--plan"]);
    expect(o.count).toBe(3);
    expect(o.basePort).toBe(9100);
    expect(o.dhtPort).toBe(51000);
    expect(o.plan).toBe(true);
  });

  it("accepts --dry-run as an alias for --plan", () => {
    expect(parseArgs(["--dry-run"]).plan).toBe(true);
  });

  it("throws on a non-positive count", () => {
    expect(() => parseArgs(["--count", "0"])).toThrow(RangeError);
  });

  it("throws on an out-of-range port", () => {
    expect(() => parseArgs(["--base-port", "70000"])).toThrow(RangeError);
  });

  it("throws on an unknown argument", () => {
    expect(() => parseArgs(["--nope"])).toThrow(/unknown argument/);
  });
});

describe("--peer-protocol", () => {
  it("puts protocol=3 on worklet 1 only", () => {
    const plan = buildOrchestratorPlan(parseArgs(["--count", "2", "--peer-protocol", "1=3"]));
    const [a, b] = plan.plan.worklets;
    expect(a.args.some((x) => x.startsWith("protocol="))).toBe(false);
    expect(b.args).toContain("protocol=3");
  });

  it("adds no protocol arg without the flag", () => {
    const plan = buildOrchestratorPlan(parseArgs([]));
    for (const w of plan.plan.worklets) {
      expect(w.args.some((x) => x.startsWith("protocol="))).toBe(false);
    }
  });

  it.each([["2=3"], ["0=0"], ["0=x"], ["1"], ["-1=3"], ["0=1.5"]])("rejects %s", (v) => {
    expect(() => parseArgs(["--count", "2", "--peer-protocol", v])).toThrow(RangeError);
  });

  it("rejects a missing value", () => {
    expect(() => parseArgs(["--peer-protocol"])).toThrow(RangeError);
  });
});

function slowLinkArgs(plan: ReturnType<typeof buildOrchestratorPlan>): string[][] {
  return plan.plan.worklets.map((worklet) =>
    worklet.args.filter((arg) => arg.startsWith("slowlink=")),
  );
}

describe("--slow-link", () => {
  it("puts slowlink=64 on worklet 1 only", () => {
    const plan = buildOrchestratorPlan(parseArgs(["--count", "2", "--slow-link", "1=64"]));
    expect(slowLinkArgs(plan)).toEqual([[], ["slowlink=64"]]);
  });

  it("adds no slowlink arg without the flag", () => {
    const plan = buildOrchestratorPlan(parseArgs(["--count", "2"]));
    expect(slowLinkArgs(plan)).toEqual([[], []]);
  });

  it.each([["2=64"], ["0=0"], ["0=x"], ["1"], ["-1=64"], ["0=1.5"]])("rejects %s", (v) => {
    expect(() => parseArgs(["--count", "2", "--slow-link", v])).toThrow(RangeError);
  });

  it("rejects a missing value", () => {
    expect(() => parseArgs(["--slow-link"])).toThrow(RangeError);
  });
});

describe("buildOrchestratorPlan", () => {
  it("produces count worklets, each with its own port + storage", () => {
    const plan = buildOrchestratorPlan({ count: 3 });
    expect(plan.registry.instances).toHaveLength(3);
    expect(plan.plan.worklets).toHaveLength(3);

    const ports = plan.plan.worklets.map((w) => w.port);
    expect(new Set(ports).size).toBe(3); // no collisions

    for (const w of plan.plan.worklets) {
      expect(w.args).toContain("mode=dev");
      expect(w.args).toContain("seed=off");
      expect(w.args).toContain(`port=${w.port}`);
      expect(w.args).toContain(`storage=${w.storageDir}`);
      expect(w.args).toContain(`bootstrap=127.0.0.1:${plan.registry.dht.port}`);
      expect(w.args[0]).toMatch(/apps\/backend\/dist\/main\.core\.gen\.js$/);
      expect(w.runtime).toBe("bare");
    }
  });

  it("points every worklet + the DHT at the same local bootstrap", () => {
    const plan = buildOrchestratorPlan({ dhtPort: 51000 });
    expect(plan.registry.dht.bootstrap).toBe("http://127.0.0.1:51000");
    expect(plan.plan.dht.bootstrap).toBe(plan.registry.dht.bootstrap);
    for (const w of plan.plan.worklets) {
      expect(w.bootstrap).toBe(plan.registry.dht.bootstrap);
    }
  });

  it("builds a DHT spawn spec from the local-dht script", () => {
    const plan = buildOrchestratorPlan({ dhtPort: 51000 });
    expect(plan.plan.dht.command).toBe("node");
    expect(plan.plan.dht.args[0]).toMatch(/apps\/backend\/scripts\/local-dht\.ts$/);
    expect(plan.plan.dht.args[1]).toBe("51000");
    expect(plan.plan.dht.runtime).toBe("node");
  });

  it("points every phone at the DHT port", () => {
    const { plan } = buildOrchestratorPlan({ count: 2, dhtPort: 41567 });
    const given = plan.worklets.map(({ args }) =>
      args.filter((arg) => arg.startsWith("bootstrap")),
    );
    expect(given).toEqual([["bootstrap=127.0.0.1:41567"], ["bootstrap=127.0.0.1:41567"]]);
  });

  it("starts every device as a phone but the last", () => {
    const { plan } = buildOrchestratorPlan({ count: 3 });
    const isPhone = plan.worklets.map(({ args }) => args.includes("device=phone"));
    expect(isPhone).toEqual([true, true, false]);
  });

  it("never lands an instance on the DHT port", () => {
    const plan = buildOrchestratorPlan({ basePort: 9000, dhtPort: 8999 });
    for (const w of plan.plan.worklets) {
      expect(w.port).not.toBe(8999);
    }
  });

  it("derives caches/inboxes per instance under storage", () => {
    const plan = buildOrchestratorPlan({ count: 2 });
    for (const w of plan.plan.worklets) {
      expect(w.args).toContain(`cache=${w.storageDir}/cache`);
      expect(w.args).toContain(`inbox=${w.storageDir}/inbox`);
    }
  });

  it("cleanup order is the reverse of the boot order", () => {
    const plan = buildOrchestratorPlan({ count: 3 });
    const bootIds = plan.boot.map((s) => s.id);
    expect(plan.cleanup.order).toEqual([...bootIds].reverse());
    // The DHT is always last to die.
    expect(plan.cleanup.order[plan.cleanup.order.length - 1]).toBe("dht");
  });

  it("resolves repo-relative paths from REPO_ROOT", () => {
    expect(REPO_ROOT.endsWith("justus")).toBe(true);
    const plan = buildOrchestratorPlan();
    expect(plan.plan.dht.args[0].startsWith(REPO_ROOT)).toBe(true);
  });

  it("DEFAULTS.storageRoot lives under the repo", () => {
    expect(DEFAULTS.storageRoot).toMatch(/\.dev-e2e-hub$/);
  });
});
