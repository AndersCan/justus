// Generates apps/ios/project.yml (XcodeGen). Pure: build-ios.ts supplies the inputs.

/** Inputs to {@link generateProjectYml}. `addons` are the `*.xcframework` file names
 * in apps/ios/addons, sorted. */
export interface ProjectYmlInputs {
  addons: string[];
  ekroohVersion: string;
  bundleId: string;
  developmentTeam: string | undefined;
  iosDeploymentTarget: string;
}

/** Everything the xcodeproj needs, freshly resolved so addon version bumps in
 * apps/backend's dependency graph cannot silently break the app build.
 * `app/Logic`, `app/Video`, `app/Convert`, the staging files, `PageView` and `ScreenshotBlock` do not need BareHost,
 * so they are compiled into the JustusTests bundle too. */
export function generateProjectYml(inputs: ProjectYmlInputs): string {
  const { addons, ekroohVersion, bundleId, developmentTeam, iosDeploymentTarget } = inputs;
  const addonLines = addons.map((f) => `      - framework: addons/${f}\n        embed: true`);
  const addonsBlock = addonLines.join("\n");

  return `name: justus
options:
  bundleIdPrefix: no.cankode
  deploymentTarget:
    iOS: "${iosDeploymentTarget}"
  createIntermediateGroups: true
packages:
  # The ekrooh root package exports both BareHost and BareKit (Worklet/IPC);
  # xcodegen links every library product, and SwiftPM embeds the binary
  # BareKit.framework.
  BareHost:
    url: https://github.com/AndersCan/ekrooh
    exactVersion: ${ekroohVersion}
targets:
  Justus:
    type: application
    platform: iOS
    deploymentTarget: "${iosDeploymentTarget}"
    sources:
      - path: app
      - path: Resources/main.core.bundle
        buildPhase: resources
      - path: Resources/WebAssets
        type: folder
        buildPhase: resources
    dependencies:
      - package: BareHost
      # Native addons produced by \`bare-link --preset ios\` (gitignored; see
      # apps/ios/scripts/build-ios.ts). Keep in sync with that output; the
      # script rewrites this file so the list always matches.
${addonsBlock}
    # Last phase: after the SwiftPM BareKit and the addons are embedded. Release
    # only (see scripts/strip-frameworks.sh). Sandboxing would block its writes
    # into the app bundle and its signing.
    postBuildScripts:
      - name: Strip prebuilt frameworks (Release)
        script: /bin/bash "$SRCROOT/scripts/strip-frameworks.sh"
        basedOnDependencyAnalysis: false
    settings:
      base:
        ENABLE_USER_SCRIPT_SANDBOXING: NO
        PRODUCT_BUNDLE_IDENTIFIER: ${bundleId}
        INFOPLIST_FILE: app/Info.plist
        # Associated domains: universal links from anderscan.github.io/justus/join.
        CODE_SIGN_ENTITLEMENTS: app/justus.entitlements
        SWIFT_VERSION: "5.0"
        # The bare-link addons sit on the framework search path.
        FRAMEWORK_SEARCH_PATHS:
          - "$(inherited)"
          - addons
        LD_RUNPATH_SEARCH_PATHS:
          - "$(inherited)"
          - "@executable_path/Frameworks"
        # iPhone only: the app does not turn upside down, which iPad multitasking
        # rejects at upload, and an iPad build would need its own store screenshots.
        TARGETED_DEVICE_FAMILY: "1"
        # Defaults for local builds. A release passes both on the xcodebuild
        # command line (apps/ios/fastlane/Fastfile); Info.plist reads them.
        MARKETING_VERSION: "1.0"
        CURRENT_PROJECT_VERSION: "1"
        # app/Assets.xcassets, rendered by scripts/render-app-icons.mjs.
        ASSETCATALOG_COMPILER_APPICON_NAME: AppIcon${
          developmentTeam
            ? `\n        DEVELOPMENT_TEAM: ${developmentTeam}\n        CODE_SIGN_STYLE: Automatic`
            : ""
        }
      configs:
        # Smaller app code. The shipped app binary is already stripped by the archive.
        Release:
          SWIFT_OPTIMIZATION_LEVEL: "-Osize"
          GCC_OPTIMIZATION_LEVEL: s
  JustusTests:
    type: bundle.unit-test
    platform: iOS
    deploymentTarget: "${iosDeploymentTarget}"
    sources:
      - path: Tests
      - path: app/Logic
      - path: app/Video
      - path: app/Convert
      - path: app/SharedCopies.swift
      - path: app/PhotoStaging.swift
      - path: app/OriginalStaging.swift
      - path: app/PageView.swift
      - path: app/ScreenshotBlock.swift
    settings:
      base:
        PRODUCT_BUNDLE_IDENTIFIER: ${bundleId}.tests
        GENERATE_INFOPLIST_FILE: YES
        SWIFT_VERSION: "5.0"
schemes:
  justus:
    build:
      targets:
        Justus: all
    run:
      config: Debug
    test:
      config: Debug
      targets:
        - JustusTests
    archive:
      config: Release
`;
}
