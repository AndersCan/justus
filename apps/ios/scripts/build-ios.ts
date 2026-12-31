#!/usr/bin/env node
/**
 * Build the generated (gitignored) inputs for the Justus iOS app:
 *
 *   - `apps/ios/addons/*.xcframework`         (`bare-link --preset ios`)
 *   - `apps/ios/Resources/main.core.bundle`   (`bare-pack --preset ios`)
 *   - `apps/ios/Resources/WebAssets/`         (copy of the apps/web build)
 *
 * then (re)generate `apps/ios/justus.xcodeproj` via xcodegen. The manifest
 * (`apps/ios/project.yml`) is itself regenerated so the embedded addon
 * xcframework list always matches what `bare-link` emitted (xcodegen does not
 * glob framework dependencies).
 *
 * Usage:
 *   node apps/ios/scripts/build-ios.ts
 *   DEVELOPMENT_TEAM=XXXXXXXXXX JUSTUS_BUNDLE_ID=com.you.justus node apps/ios/scripts/build-ios.ts
 *
 * Requires:
 *   - the Bare Kit native addons for the p2p stack — `apps/backend`'s
 *     dependencies must include them (corestore/hyperdrive/hyperswarm pull the
 *     native addons; keep them in `dependencies`, not `devDependencies`)
 *   - network access for SwiftPM to fetch BareHost + BareKit from the ekrooh
 *     `v<@ekrooh/bare version>` tag (no sibling ekrooh checkout needed)
 *   - `xcodegen` on PATH
 */
import { execFileSync } from "node:child_process";
import { cpSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { setMinimumOSVersion } from "./framework-minimum-os.ts";
import { generateProjectYml } from "./project-yml.ts";

const scriptDir = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(scriptDir, "../../..");
const iosDir = path.join(root, "apps/ios");
const addonsDir = path.join(iosDir, "addons");
const resourcesDir = path.join(iosDir, "Resources");
const webAssetsDir = path.join(resourcesDir, "WebAssets");

// BareHost (and the BareKit runtime it bundles as a SwiftPM binary target) is
// fetched from the ekrooh git tag matching the installed @ekrooh/bare, so the
// native host and the JS framework stay in lockstep.
const ekroohVersion: string = JSON.parse(
  readFileSync(path.join(root, "node_modules/@ekrooh/bare/package.json"), "utf8"),
).version;

// Optional: sign for a physical device (`DEVELOPMENT_TEAM=XXXXXXXXXX`), and a
// bundle ID override for personal teams that cannot claim `no.cankode.justus`.
const developmentTeam = process.env.DEVELOPMENT_TEAM;
const bundleId = process.env.JUSTUS_BUNDLE_ID ?? "no.cankode.justus";

const iosDeploymentTarget = "16.4";

interface RunOptions {
  args: string[];
}

function run(cmd: string, options: RunOptions): void {
  execFileSync(cmd, options.args, { cwd: root, stdio: "inherit" });
}

console.log("Building the worklet bundle (apps/backend)...");
run("pnpm", { args: ["--filter", "@justus/backend", "run", "build"] });

console.log("Linking native addons for iOS...");
rmSync(addonsDir, { recursive: true, force: true });
mkdirSync(addonsDir, { recursive: true });
run("node_modules/.bin/bare-link", {
  args: ["--preset", "ios", "--out", "apps/ios/addons", "apps/backend"],
});

exitOnError(raiseAddonMinimumOSVersion(iosDeploymentTarget));

console.log("Packing main.core.bundle for iOS...");
mkdirSync(resourcesDir, { recursive: true });
run("node_modules/.bin/bare-pack", {
  args: [
    "--preset",
    "ios",
    "--out",
    "apps/ios/Resources/main.core.bundle",
    "apps/backend/dist/main.core.gen.js",
  ],
});

console.log("Building web assets (apps/web)...");
run("pnpm", { args: ["--filter", "@justus/web", "run", "build:phone"] });

console.log("Copying web assets into Resources/WebAssets...");
rmSync(webAssetsDir, { recursive: true, force: true });
mkdirSync(webAssetsDir, { recursive: true });
const webBuildOut = path.join(root, "apps/web/dist-phone");
for (const entry of readdirSync(webBuildOut)) {
  cpSync(path.join(webBuildOut, entry), path.join(webAssetsDir, entry), {
    recursive: true,
  });
}

console.log("Generating apps/ios/project.yml + justus.xcodeproj...");
const addonFiles = readdirSync(addonsDir);
const addons = addonFiles.filter((f) => f.endsWith(".xcframework"));
addons.sort();
writeFileSync(
  path.join(iosDir, "project.yml"),
  generateProjectYml({ addons, ekroohVersion, bundleId, developmentTeam, iosDeploymentTarget }),
);

execFileSync("xcodegen", ["generate"], { cwd: iosDir, stdio: "inherit" });

console.log(
  "Done. Run on a simulator with `node apps/ios/scripts/run-ios.ts` (boots, builds, installs, launches).",
);

/**
 * bare-link hardcodes MinimumOSVersion 14.0, but some prebuilds need 15.0, and
 * App Store upload rejects a framework whose minos exceeds its plist value (90208).
 * Editing a plist breaks the ad-hoc signature bare-link wrote, so each edited
 * framework and then every xcframework is re-signed the same way bare-link does.
 */
function raiseAddonMinimumOSVersion(version: string): { ok: true } | { ok: false; error: string } {
  const entries = readdirSync(addonsDir, { recursive: true }).map(String);
  const plistEntries = entries.filter(
    (entry) => path.basename(entry) === "Info.plist" && path.dirname(entry).endsWith(".framework"),
  );
  const editedFrameworks = new Set<string>();
  for (const entry of plistEntries) {
    const plistPath = path.join(addonsDir, entry);
    const updated = setMinimumOSVersion(readFileSync(plistPath, "utf8"), { version });
    if (!updated.ok) {
      return { ok: false, error: `${plistPath}: ${updated.error}` };
    }
    writeFileSync(plistPath, updated.text);
    editedFrameworks.add(path.dirname(plistPath));
  }
  const xcNames = readdirSync(addonsDir).filter((name) => name.endsWith(".xcframework"));
  const xcframeworks = xcNames.map((name) => path.join(addonsDir, name));
  for (const dir of [...editedFrameworks, ...xcframeworks]) {
    run("codesign", { args: ["--timestamp=none", "--force", "--sign", "-", dir] });
  }
  return { ok: true };
}

function exitOnError(result: { ok: true } | { ok: false; error: string }): void {
  if (!result.ok) {
    console.error(result.error);
    process.exit(1);
  }
}
