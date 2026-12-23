import { fileURLToPath } from "node:url";
import { defineConfig, mergeConfig } from "vite-plus";
import web from "../../../apps/web/vite.config.ts";

/** The whole app as it ships, built where its test expects it. */
export default mergeConfig(
  web,
  defineConfig({
    root: fileURLToPath(new URL("../../../apps/web", import.meta.url)),
    build: {
      outDir: fileURLToPath(new URL("../../../test-results/video-app", import.meta.url)),
      emptyOutDir: true,
    },
  }),
);
