import { expect, test } from "vite-plus/test";
import { generateProjectYml, type ProjectYmlInputs } from "./project-yml.ts";

const inputs: ProjectYmlInputs = {
  addons: ["bare-a.xcframework", "bare-b.xcframework"],
  ekroohVersion: "0.7.0",
  bundleId: "no.example.justus",
  developmentTeam: undefined,
  iosDeploymentTarget: "16.4",
};

test("lists each addon xcframework as an embedded dependency, in the order given", () => {
  const yml = generateProjectYml(inputs);
  expect(yml).toContain(
    "      - framework: addons/bare-a.xcframework\n        embed: true\n" +
      "      - framework: addons/bare-b.xcframework\n        embed: true",
  );
});

test("runs the strip script as the last build phase, outside dependency analysis and sandboxing", () => {
  const yml = generateProjectYml(inputs);
  expect(yml).toContain(
    '    postBuildScripts:\n      - name: Strip prebuilt frameworks (Release)\n        script: /bin/bash "$SRCROOT/scripts/strip-frameworks.sh"\n        basedOnDependencyAnalysis: false',
  );
  expect(yml).toContain("ENABLE_USER_SCRIPT_SANDBOXING: NO");
});

test("sets smaller optimisation for Release only", () => {
  const yml = generateProjectYml(inputs);
  expect(yml).toContain(
    '      configs:\n        # Smaller app code. The shipped app binary is already stripped by the archive.\n        Release:\n          SWIFT_OPTIMIZATION_LEVEL: "-Osize"\n          GCC_OPTIMIZATION_LEVEL: s\n',
  );
});

test("uses the bundle id, deployment target and development team it is given", () => {
  const yml = generateProjectYml({ ...inputs, developmentTeam: "TEAM123456" });
  expect(yml).toContain("PRODUCT_BUNDLE_IDENTIFIER: no.example.justus\n");
  expect(yml).toContain('iOS: "16.4"');
  expect(yml).toContain("DEVELOPMENT_TEAM: TEAM123456");
  expect(yml).toContain("exactVersion: 0.7.0");
});

test("omits the development team when none is set", () => {
  expect(generateProjectYml(inputs)).not.toContain("DEVELOPMENT_TEAM");
});

test("signs the app target with the associated-domains entitlements file, and the test bundle not", () => {
  const yml = generateProjectYml(inputs);
  const split = yml.indexOf("  JustusTests:");
  expect(entitlementLines(yml.slice(0, split))).toEqual([
    "        CODE_SIGN_ENTITLEMENTS: app/justus.entitlements",
  ]);
  expect(entitlementLines(yml.slice(split))).toEqual([]);
});

function entitlementLines(text: string): string[] {
  return text.match(/^ *CODE_SIGN_ENTITLEMENTS:.*$/gm) ?? [];
}
