import { afterEach, describe, expect, it, vi } from "vite-plus/test";
import config from "./vite.config.ts";
import { copyEditConfig } from "./config.ts";

const PLUGIN = "justus-copy-edits";

function isNamed(value: unknown): value is { name: string } {
  return (
    typeof value === "object" && value !== null && "name" in value && typeof value.name === "string"
  );
}

interface PluginsConfig {
  plugins?: unknown[];
}

/** Names of the copy-edit plugins the config adds, read from the config object itself. */
function copyEditPluginNames(viteConfig: PluginsConfig): string[] {
  const names: string[] = [];
  for (const entry of viteConfig.plugins ?? []) {
    const plugins: unknown[] = Array.isArray(entry) ? entry : [entry];
    for (const plugin of plugins) {
      if (isNamed(plugin) && plugin.name === PLUGIN) names.push(plugin.name);
    }
  }
  return names;
}

describe("vite config copy-edit plugin", () => {
  afterEach(() => {
    vi.doUnmock("./config.ts");
    vi.resetModules();
  });

  it("is added exactly when the boot config says VITE_COPY_EDIT=1", () => {
    // Under `pnpm dev:copy` the config enables the plugin; in a build or plain `pnpm dev` it is absent.
    expect(copyEditPluginNames(config)).toEqual(copyEditConfig.enabled ? [PLUGIN] : []);
  });

  it("adds the plugin when the boot config is enabled", async () => {
    vi.resetModules();
    vi.doMock("./config.ts", () => ({ copyEditConfig: { enabled: true, editsFile: undefined } }));
    const enabled = await import("./vite.config.ts");
    expect(copyEditPluginNames(enabled.default)).toEqual([PLUGIN]);
  });

  it("omits the plugin when the boot config is disabled", async () => {
    vi.resetModules();
    vi.doMock("./config.ts", () => ({ copyEditConfig: { enabled: false, editsFile: undefined } }));
    const disabled = await import("./vite.config.ts");
    expect(copyEditPluginNames(disabled.default)).toEqual([]);
  });
});
