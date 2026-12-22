import { fileURLToPath } from "node:url";
import { defineConfig, mergeConfig } from "vite-plus";
import web from "../../../apps/web/vite.config.ts";

const SWITCH_FILE = "/core/src/video/video-switch.ts";
const OFF = '= "off"';

/** The whole app as it ships, but with videos switched on. */
export default mergeConfig(
  web,
  defineConfig({
    root: fileURLToPath(new URL("../../../apps/web", import.meta.url)),
    plugins: [
      {
        name: "videos-on",
        enforce: "pre",
        transform(code, id) {
          if (!id.endsWith(SWITCH_FILE)) {
            return undefined;
          }
          if (!code.includes(OFF)) {
            throw new Error("the video switch is no longer off here: drop this plugin");
          }
          return code.replace(OFF, '= "on"');
        },
      },
    ],
    build: {
      outDir: fileURLToPath(new URL("../../../test-results/video-app", import.meta.url)),
      emptyOutDir: true,
    },
  }),
);
