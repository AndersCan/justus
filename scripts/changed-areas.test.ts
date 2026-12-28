import { expect, test } from "vite-plus/test";
import { AREAS, areasOf, outputLines } from "./changed-areas.ts";

function affected(...paths: string[]): string[] {
  const areas = areasOf(paths);
  return AREAS.filter((area) => areas.has(area));
}

const WEB = ["e2e", "peers", "viewer", "encoder", "desktop"];

test.each([
  "pnpm-lock.yaml",
  "package.json",
  "vite.config.ts",
  "playwright.config.ts",
  "patches/some.patch",
  ".github/workflows/ci.yml",
  ".github/workflows/mac.yml",
  "packages/core/src/index.ts",
  "packages/core/src/index.test.ts",
  "apps/backend/src/photo-store.ts",
  "apps/backend/package.json",
  "apps/android/package.json",
  "apps/web/vite.config.ts",
  "scripts/changed-areas.ts",
  "scripts/e2e-server.ts",
  "assets/sample-photos/one.jpg",
  "a-new-folder/file.ts",
  "apps/a-new-app/main.ts",
])("%s affects every job", (path) => {
  expect(affected(path)).toEqual([...AREAS]);
});

test.each([
  "docs/adr/0001.md",
  "docs/site/public/join/join.js",
  "AGENTS.md",
  "apps/web/CHANGELOG.md",
  ".bumpy/a.md",
  ".maestro/flows/first-run.yaml",
  "store-listing.json",
  "scripts/check-user-bumps.test.ts",
  "apps/ios/Tests/VideoShrinkTests.swift",
  "apps/ios/app/JustusApp.swift",
  "apps/android/fastlane/metadata/android/en-US/title.txt",
  "apps/android/app/src/androidTest/java/io/justus/app/VideoTest.kt",
  "apps/web/src/gateway.test.ts",
  "apps/web/src/machines/__runs__/app.test.json",
])("%s affects no slow job", (path) => {
  expect(affected(path)).toEqual([]);
});

test.each([
  ["apps/web/src/copy/en.json", ["e2e"]],
  ["apps/web/src/copy/fill.ts", WEB],
  ["apps/web/src/views/album-full.ts", WEB],
  ["apps/web/public/favicon.svg", WEB],
  ["apps/backend/test/search/album-search.ts", ["backend"]],
  ["apps/backend/src/shared-in/inbox.test.ts", ["backend"]],
  ["apps/android/app/src/main/java/io/justus/app/MainActivity.kt", ["android"]],
  ["apps/android/app/src/test/java/io/justus/app/SharedInTest.kt", ["android"]],
  ["apps/desktop/src/command.zig", ["desktop"]],
  ["e2e/gallery.spec.ts", ["e2e"]],
  ["e2e/copy-edit/edit-mode.spec.ts", ["e2e"]],
  ["e2e/copy.ts", WEB],
  ["e2e/p2p/cross-instance.spec.ts", ["peers"]],
  ["e2e/p2p/steps.ts", WEB],
  ["e2e/hub/ports.ts", ["peers"]],
  ["e2e/video-viewer/viewer.spec.ts", ["viewer"]],
  ["e2e/video-encoder/remux.spec.ts", ["encoder"]],
  ["e2e/video-encoder/clips.ts", ["viewer", "encoder", "desktop"]],
  ["e2e/video-in-app/play-video.js", ["viewer", "encoder", "desktop", "android"]],
])("%s affects %j", (path, areas) => {
  expect(affected(path)).toEqual(areas);
});

test("a change affects what any of its files affects", () => {
  expect(affected(".bumpy/a.md", "apps/desktop/build.zig", "apps/android/build.gradle")).toEqual([
    "desktop",
    "android",
  ]);
});

test("one file without a rule is enough to affect every job", () => {
  expect(affected("docs/ROADMAP.md", "tsconfig.json")).toEqual([...AREAS]);
});

test("an empty change affects every job", () => {
  expect(affected()).toEqual([...AREAS]);
});

test("every area gets a line, so a skipped job was always named", () => {
  expect(outputLines(new Set(["desktop"]))).toBe(
    "backend=false\ne2e=false\npeers=false\nviewer=false\nencoder=false\ndesktop=true\nandroid=false\n",
  );
});
