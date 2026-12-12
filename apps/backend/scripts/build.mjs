import { build } from "esbuild";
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

export function workletBuildOptions(entry = workletEntry, outfile = workletOutfile) {
  return {
    entryPoints: [entry],
    outfile,
    bundle: true,
    external: workletExternal,
    platform: "node",
    format: "esm",
    logLevel: "info",
  };
}

// Importers (dev.mjs, test-bare.mjs) only want the options, not a build.
if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  await build(workletBuildOptions());
}
