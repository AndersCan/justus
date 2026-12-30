import { defineConfig } from "@playwright/test";
import hub from "./playwright.hub.config.ts";

/** Takes the app pictures of the store images. `FFMPEG_DIR` names the folder of ffmpeg, when it is not on the path. */
export default defineConfig(hub, {
  testDir: "./e2e/store-pictures",
  testMatch: ["take-pictures.ts", "take-tablet-pictures.ts"],
  maxFailures: 1,
});
