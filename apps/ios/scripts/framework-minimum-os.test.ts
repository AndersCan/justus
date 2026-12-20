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
