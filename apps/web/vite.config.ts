import { copyEditConfig } from "./config.ts";
import { copyEditsPlugin } from "./copy-edits-plugin.ts";
import { defineConfig } from "vite-plus";
import { buildVersion } from "../../scripts/build-version/build-version.ts";
import { fileURLToPath } from "node:url";
import UnoCSS from "unocss/vite";

export default defineConfig({
  root: ".",
  base: "/",
  define: { __JUSTUS_VERSION__: JSON.stringify(buildVersion()) },
  plugins: [
    UnoCSS(fileURLToPath(new URL("./uno.config.ts", import.meta.url))),
    // Dev only: `pnpm dev:copy` sets VITE_COPY_EDIT=1; the plugin is serve-only, so builds never contain it.
    ...(copyEditConfig.enabled ? [copyEditsPlugin({ editsFile: copyEditConfig.editsFile })] : []),
  ],
  server: {
    // The dev worklet admits exactly this page origin (`origin=` in
    // apps/backend/scripts/dev.ts), so the port must not drift.
    port: 5173,
    strictPort: true,
    proxy: {
      // Same-origin for the worklet's `POST /photos` upload route in dev
      // (the loopback server answers at :8080; media GETs are absolute URLs
      // and bypass this proxy).
      "/photos": {
        target: "http://127.0.0.1:8080",
        // The worklet refuses a `Host` other than its own bound address.
        changeOrigin: true,
      },
      // Forward the web-layer log collector POST to the worklet's loopback
      // server so browser dev reaches `POST /__logs` same-origin (issue #14).
      "/__logs": {
        target: "http://127.0.0.1:8080",
        changeOrigin: true,
      },
    },
  },
  build: {
    outDir: "dist",
    emptyOutDir: true,
  },
  // Unit tests run in node — the machines' glue (actor-utils) is pure and must
  // not pull the Bare-backed `gateway`, so keep the suite off the DOM.
  test: {
    environment: "node",
    include: ["src/**/*.test.ts", "*.test.ts"],
    globalSetup: ["../../scripts/config/isolate-test-home.ts"],
  },
});
