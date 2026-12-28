// Replaced at build time by `define` in scripts/build.ts with the Android app's version.
declare const __JUSTUS_VERSION__: string | undefined;

/** The version people see in the store (a test build adds its commit), or "unknown" where the define is missing (unit tests, other tools). */
export const appVersion: string =
  typeof __JUSTUS_VERSION__ === "string" ? __JUSTUS_VERSION__ : "unknown";
