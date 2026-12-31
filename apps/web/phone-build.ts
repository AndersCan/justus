import { fileURLToPath } from "node:url";
import type { Plugin } from "vite-plus";

/**
 * In the phone build, the module that starts the video worker is replaced by a stub before
 * Vite transforms it. Vite emits `new Worker(new URL(...))` as a chunk while it transforms
 * that module, so the swap must happen at resolve time. Only `video-encoder/index.ts`
 * imports `./start-video-worker`, so matching the specifier is enough.
 */
export const phoneWorkerAlias = {
  find: /^\.\/start-video-worker$/,
  replacement: fileURLToPath(
    new URL("./src/video-encoder/start-video-worker.phone.ts", import.meta.url),
  ),
};

/** `vite build --mode phone` writes `dist-phone` (never `dist`) and uses the stub. */
export function phoneBuild(): Plugin {
  return {
    name: "justus-phone-build",
    config(_config, env) {
      if (env.mode !== "phone") return undefined;
      return { build: { outDir: "dist-phone" }, resolve: { alias: [phoneWorkerAlias] } };
    },
  };
}
