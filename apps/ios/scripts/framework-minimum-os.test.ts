import { expect, test } from "vite-plus/test";
import { setMinimumOSVersion } from "./framework-minimum-os.ts";

const plist = `<dict>
\t<key>MinimumOSVersion</key>
\t<string>14.0</string>
\t<key>CFBundleName</key>
\t<string>bare-pipe</string>
</dict>`;

test("replaces the MinimumOSVersion value and leaves the rest of the plist alone", () => {
  expect(setMinimumOSVersion(plist, { version: "16.4" })).toEqual({
    ok: true,
    text: plist.replace("14.0", "16.4"),
  });
});

test("fails when the plist has no MinimumOSVersion key", () => {
  expect(
    setMinimumOSVersion("<dict><key>CFBundleName</key><string>x</string></dict>", {
      version: "16.4",
    }),
  ).toEqual({ ok: false, error: "Info.plist has no MinimumOSVersion key" });
});

test("fails instead of lowering a framework that needs a newer iOS", () => {
  const newer = plist.replace("14.0", "17.2");
  expect(setMinimumOSVersion(newer, { version: "16.4" })).toEqual({
    ok: false,
    error: "MinimumOSVersion is 17.2, higher than the app's 16.4",
  });
});

test("compares version parts as numbers, and a missing part as 0", () => {
  const cases = [
    ["16.0", "16"],
    ["9.0", "16.4"],
    ["16.10", "16.4"],
  ] as const;
  const accepted = cases.map(
    ([current, version]) => setMinimumOSVersion(plist.replace("14.0", current), { version }).ok,
  );
  expect(accepted).toEqual([true, true, false]);
});
