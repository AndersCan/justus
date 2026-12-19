import { defineConfig } from "@playwright/test";

/**
 * Alt+E copy editor against the dev server with VITE_COPY_EDIT=1. The edits
 * file lives under test-results/. Terms are accepted up front so the terms gate
 * is skipped, but welcome-seen stays unset so Welcome still shows.
 */
export default defineConfig({
  testDir: "./e2e/copy-edit",
  fullyParallel: false,
  workers: 1,
  reporter: "list",
  use: {
    baseURL: "http://127.0.0.1:5174",
    storageState: {
      cookies: [],
      origins: [
        {
          origin: "http://127.0.0.1:5174",
          localStorage: [{ name: "justus:terms-accepted", value: "1" }],
        },
      ],
    },
    // Text rendered by t(id) carries its copy id, so getByTestId(id) finds it.
    testIdAttribute: "data-copy-id",
  },
  webServer: {
    command:
      "VITE_TRANSPORT_MODE=mock VITE_COPY_EDIT=1 JUSTUS_COPY_EDITS_FILE=test-results/copy-edits.json pnpm --filter @justus/web exec vp dev --host 127.0.0.1 --port 5174 --strictPort",
    url: "http://127.0.0.1:5174",
    reuseExistingServer: false,
    timeout: 90_000,
  },
  projects: [{ name: "chromium", use: { browserName: "chromium" } }],
});
