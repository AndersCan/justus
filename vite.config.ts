import { defineConfig } from "vite-plus";
import { mantaqViz } from "@mantaq/inspect/vite";
import { fileURLToPath } from "node:url";

export default defineConfig({
  staged: {
    "*": "vp check --fix",
  },
  fmt: {
    ignorePatterns: [
      "apps/web/src/design/**",
      // The iOS release job installs bundler gems into apps/ios/vendor/bundle; those are third-party files, not ours to format.
      "apps/ios/vendor/**",
      "packages/core/fixtures/shared-in-batch.v1.json",
      // The walk recorder rewrites __runs__ in its own layout on every test run; formatting them dirties the tree each time.
      "**/__runs__/**",
    ],
    /** html templates keep their hand layout, so a tag with many attributes can stay one attribute per line instead of being folded back whenever it fits. */
    overrides: [
      {
        files: ["**/*.{ts,mts,cts,js,mjs,cjs}"],
        options: { embeddedLanguageFormatting: "off" },
      },
    ],
  },
  lint: {
    jsPlugins: [{ name: "vite-plus", specifier: "vite-plus/oxlint-plugin" }],
    rules: { "vite-plus/prefer-vite-plus-imports": "error" },
    ignorePatterns: ["apps/web/src/design/**"],
    options: { typeAware: true, typeCheck: true },
    // The backend runs in Bare, which lacks these Web globals (#200: a
    // `new TextDecoder()` made every peer record read as missing on devices).
    overrides: [
      {
        files: ["apps/backend/src/**/*.ts"],
        rules: {
          "no-restricted-globals": [
            "error",
            { name: "TextDecoder", message: "Bare has no TextDecoder: use Buffer.toString." },
            { name: "TextEncoder", message: "Bare has no TextEncoder: use Buffer.from." },
            { name: "atob", message: "Bare has no atob: use base64ToBytes." },
            { name: "btoa", message: "Bare has no btoa." },
          ],
        },
      },
      // The p2p and file libraries are reached only through ports (src/ports); only adapters and the composition root main.core.ts import them (docs/adr/0002 decision 5).
      {
        files: ["apps/backend/src/**/*.ts"],
        rules: {
          "no-restricted-imports": [
            "error",
            {
              patterns: [
                {
                  regex:
                    "^(hyperswarm|hyperdrive|hypercore|corestore|protomux|hyperdht|bare-fs|bare-path)(/|$)",
                  message:
                    "Import p2p and file libraries only in src/adapters (or main.core.ts); use a port from src/ports.",
                },
              ],
            },
          ],
        },
      },
      {
        files: ["apps/backend/src/adapters/**/*.ts", "apps/backend/src/main.core.ts"],
        rules: { "no-restricted-imports": "off" },
      },
    ],
  },
  run: {
    cache: true,
  },
  // `e2e/` holds Playwright specs (run via `pnpm test:e2e` / `playwright test`),
  // not vitest specs. Vitest's default exclude only covers node_modules/.git,
  // so a bare `vp test run` otherwise globs e2e/*.spec.ts and loads
  // @playwright/test through its own module runner — Playwright then errors
  // ("two versions of @playwright/test" / "test() in async describe"). Keep the
  // root project out of vitest discovery so the e2e suite stays Playwright-only.
  test: {
    exclude: ["**/node_modules/**", "**/.git/**", "**/e2e/**", "**/.claude/**"],
    globalSetup: [fileURLToPath(new URL("./scripts/config/isolate-test-home.ts", import.meta.url))],
    /**
     * Machine replays never reach a backend. Without the mock, each refused
     * socket leaves invokes pending past their test, and the messenger's 5s
     * timer logs after the file has finished.
     */
    env: { VITE_TRANSPORT_MODE: "mock" },
  },
  plugins: [mantaqViz({ machines: "src/**/*.machine.ts" })],
});
