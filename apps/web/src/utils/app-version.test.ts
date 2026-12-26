import { expect, test } from "vite-plus/test";
import { appVersion } from "./app-version";

test("without the build define the version is unknown", () => {
  expect(appVersion).toBe("unknown");
});
