import path from "node:path";
import { beforeEach, describe, expect, test } from "vite-plus/test";
import { DEVICE_PREF_MAX_LENGTH, type DevicePrefKey } from "@justus/core";
import { createFakeFiles, type FakeFiles } from "../../test/fakes/fake-files";
import { createDevicePrefsStore, PREFS_BAD_VALUE, PREFS_NEWER_VERSION } from "./store";

let files: FakeFiles;
let dir = "";
beforeEach(() => {
  files = createFakeFiles();
  dir = files.mkdtempSync(path.join("/", "prefs-"));
});

/** A store on the same folder, as after the app starts again. */
function open() {
  return createDevicePrefsStore({ dir, files, paths: path });
}
function file() {
  return path.join(dir, "device-prefs.json");
}

describe("device prefs store", () => {
  test("a missing file reads as no choices", () => {
    expect(open().read()).toEqual([null, {}]);
  });

  test("agreeing to the terms is still there after the app starts again", () => {
    expect(open().write({ key: "terms-accepted", value: "1" })).toEqual([null, {}]);
    expect(open().read()).toEqual([null, { "terms-accepted": "1" }]);
  });

  test("a second choice keeps the first, also across a start", () => {
    const store = open();
    store.write({ key: "terms-accepted", value: "1" });
    store.write({ key: "theme", value: "dark" });
    open().write({ key: "photo-sort", value: "taken" });
    expect(open().read()).toEqual([
      null,
      { "terms-accepted": "1", theme: "dark", "photo-sort": "taken" },
    ]);
  });

  test("an emptied choice is kept as empty, so an older copy in the page never comes back", () => {
    open().write({ key: "profile-picture", value: "" });
    expect(open().read()).toEqual([null, { "profile-picture": "" }]);
  });

  test("a file that is not JSON reads as empty and is replaced on write", () => {
    files.writeFileSync(file(), "not json {");
    const store = open();
    expect(store.read()).toEqual([null, {}]);
    store.write({ key: "theme", value: "light" });
    expect(open().read()).toEqual([null, { theme: "light" }]);
  });

  test("unknown keys and values that are not text are left out", () => {
    const values = { theme: 4, "terms-accepted": "1", other: "x" };
    files.writeFileSync(file(), JSON.stringify({ version: 1, values }));
    expect(open().read()).toEqual([null, { "terms-accepted": "1" }]);
  });

  test("a newer version errors on read and write, and the file stays as it was", () => {
    const newer = '{"version":2,"x":1}';
    files.writeFileSync(file(), newer);
    const store = open();
    expect(store.read()[0]?.code).toBe(PREFS_NEWER_VERSION);
    expect(store.write({ key: "theme", value: "dark" })[0]?.code).toBe(PREFS_NEWER_VERSION);
    expect(files.readFileSync(file(), "utf8")).toBe(newer);
  });

  test("a value too long to send back is refused and the saved choices stay readable", () => {
    const store = open();
    store.write({ key: "terms-accepted", value: "1" });
    const tooLong = "x".repeat(DEVICE_PREF_MAX_LENGTH + 1);
    expect(store.write({ key: "profile-picture", value: tooLong })[0]?.code).toBe(PREFS_BAD_VALUE);
    expect(open().read()).toEqual([null, { "terms-accepted": "1" }]);
  });

  test("a key that is not a known choice is refused", () => {
    const key = "other" as DevicePrefKey;
    expect(open().write({ key, value: "x" })[0]?.code).toBe(PREFS_BAD_VALUE);
  });
});
