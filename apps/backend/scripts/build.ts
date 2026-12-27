import { build } from "esbuild";
import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

/** Packages that must resolve at runtime from node_modules under the Bare
 * runtime: the framework, the p2p stack (+ native addons), and the bare-*
 * builtins. `@justus/core` and all local source get bundled. */
export const workletExternal = [
  "@ekrooh/bare",
  "corestore",
  "hypercore",
  "hypercore-crypto",
  "hyperdrive",
  "hyperswarm",
  "bare-crypto",
  "bare-encoding",
  "bare-fs",
  "bare-path",
  "bare-pipe",
  "sodium-native",
];

export const workletEntry = "src/main.core.ts";
export const workletOutfile = "dist/main.core.gen.js";

// The version people see in the stores is the Android app's, not this package's.
const storeVersion: string = JSON.parse(
  readFileSync(new URL("../../android/package.json", import.meta.url), "utf8"),
).version;

interface WorkletBuildOptions {
  entryPoints: string[];
  outfile: string;
  bundle: true;
  external: string[];
  platform: "node";
  format: "esm";
  logLevel: "info";
  define: Record<string, string>;
}

interface WorkletBuildOptionsOptions {
  outfile?: string;
}

export function workletBuildOptions(
  entry: string = workletEntry,
  options: WorkletBuildOptionsOptions = {},
): WorkletBuildOptions {
  return {
    entryPoints: [entry],
    outfile: options.outfile ?? workletOutfile,
    bundle: true,
    external: workletExternal,
    platform: "node",
    format: "esm",
    logLevel: "info",
    define: { __JUSTUS_VERSION__: JSON.stringify(storeVersion) },
  };
}

// Importers (dev.ts, test-bare.ts) only want the options, not a build.
if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  await build(workletBuildOptions());
}
