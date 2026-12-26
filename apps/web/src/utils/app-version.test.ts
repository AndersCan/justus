import { expect, test } from "vite-plus/test";
import { appVersion } from "./app-version";

test("the version is the one people see in the store", () => {
  expect(appVersion).toMatch(/^\d+\.\d+\.\d+$/);
});
