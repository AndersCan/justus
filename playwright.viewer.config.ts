import { defineConfig } from "@playwright/test";
import welcomeSeen from "./e2e/welcome-seen.json" with { type: "json" };

/**
 * The video viewer on the real stack in real Google Chrome: Playwright's own Chromium has no H.264
 * and no AAC. `CHROME_PATH` names a Chrome that is not installed where Playwright looks.
 */
const chromePath = process.env.CHROME_PATH;

/** Not the port of `pnpm test:e2e`, so both can run at once. */
const PORT = 8098;
const origin = `http://127.0.0.1:${PORT}`;

export default defineConfig({
  testDir: "./e2e/video-viewer",
  outputDir: "test-results/viewer-traces",
  // The tests share one album, and the last one deletes from it.
  fullyParallel: false,
  workers: 1,
  forbidOnly: !!process.env.CI,
  timeout: 60_000,
  reporter: "list",
  use: {
    baseURL: origin,
    browserName: "chromium",
    trace: "retain-on-failure",
    // The clip comes from a server inside the test, and the app's page only loads its own origin.
    bypassCSP: true,
    storageState: {
      cookies: [],
      origins: welcomeSeen.origins.map(({ localStorage }) => ({ origin, localStorage })),
    },
    ...(chromePath ? { launchOptions: { executablePath: chromePath } } : { channel: "chrome" }),
  },
  webServer: {
    command: "node scripts/e2e-server.ts",
    env: { JUSTUS_E2E_PORT: String(PORT) },
    url: `${origin}/index.html`,
    reuseExistingServer: false,
    timeout: 90_000,
  },
});
