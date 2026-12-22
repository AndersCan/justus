import { defineConfig } from "@playwright/test";

/**
 * The browser video encoder in real Google Chrome: Playwright's own Chromium has no H.264 and no
 * AAC. `CHROME_PATH` names a Chrome that is not installed where Playwright looks.
 */
const chromePath = process.env.CHROME_PATH;

export default defineConfig({
  testDir: "./e2e/video-encoder",
  outputDir: "test-results/video-traces",
  fullyParallel: false,
  workers: 1,
  forbidOnly: !!process.env.CI,
  timeout: 180_000,
  reporter: "list",
  use: {
    baseURL: "http://127.0.0.1:8096",
    browserName: "chromium",
    ...(chromePath ? { launchOptions: { executablePath: chromePath } } : { channel: "chrome" }),
  },
  webServer: [
    {
      command:
        "pnpm exec vp build --config e2e/video-encoder/page/vite.config.ts e2e/video-encoder/page && node e2e/video-encoder/serve.ts",
      url: "http://127.0.0.1:8096/",
      reuseExistingServer: false,
      timeout: 90_000,
    },
    {
      command: "node e2e/video-encoder/app/serve.ts",
      url: "http://127.0.0.1:8097/index.html",
      reuseExistingServer: false,
      timeout: 120_000,
    },
  ],
});
