import { describe, expect, it } from "vite-plus/test";
import config from "./vite.config.ts";
import { copyEditConfig } from "./config.ts";

const PLUGIN = "justus-copy-edits";

function isNamed(value: unknown): value is { name: string } {
  return (
    typeof value === "object" && value !== null && "name" in value && typeof value.name === "string"
  );
}

/** Names of the copy-edit plugins the config adds, read from the config object itself. */
function copyEditPluginNames(): string[] {
  const names: string[] = [];
  for (const entry of config.plugins ?? []) {
    const plugins: unknown[] = Array.isArray(entry) ? entry : [entry];
    for (const plugin of plugins) {
      if (isNamed(plugin) && plugin.name === PLUGIN) names.push(plugin.name);
    }
  }
  return names;
}

describe("vite config copy-edit plugin", () => {
  it("is added exactly when the boot config says VITE_COPY_EDIT=1", () => {
    // Under `pnpm dev:copy` the config enables the plugin; in a build or plain `pnpm dev` it is absent.
    expect(copyEditPluginNames()).toEqual(copyEditConfig.enabled ? [PLUGIN] : []);
  });
});
