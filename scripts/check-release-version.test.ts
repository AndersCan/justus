import { ANDROID_PACKAGE, versionProblem } from "./check-release-version.ts";
import { expect, test } from "vite-plus/test";

test("a release may only upload the version bumpy wrote into the Android package", () => {
  expect(versionProblem("0.6.0", { packageVersion: "0.6.0" })).toBeUndefined();
  expect(versionProblem("v0.6.0", { packageVersion: "0.6.0" })).toBeUndefined();
});

test("a typed version that differs from the package version is refused", () => {
  // Pending bump files make bumpy status say 0.6.1 while the released package is still 0.6.0.
  expect(versionProblem("0.6.1", { packageVersion: "0.6.0" })).toBe(
    `Release version "0.6.1" is not the version in ${ANDROID_PACKAGE} ("0.6.0"); release that version, or run bumpy version first.`,
  );
  expect(versionProblem("0.6", { packageVersion: "0.6.0" })).toBeDefined();
});
