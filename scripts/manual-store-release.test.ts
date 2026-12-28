import { readFileSync } from "node:fs";
import { expect, test } from "vite-plus/test";

function read(path: string): string {
  return readFileSync(new URL(`../${path}`, import.meta.url), "utf8");
}

function matches(text: string, pattern: RegExp): string[] {
  return [...text.matchAll(pattern)].map(([match]) => match);
}

test("an App Store submission waits for a person to release it", () => {
  const releases =
    /automatic_release: \w+|ReleaseType::\w+|create_app_store_version_release_request/g;
  expect(matches(read("apps/ios/fastlane/Fastfile"), releases)).toEqual([
    "ReleaseType::MANUAL",
    "automatic_release: false",
    "automatic_release: false",
  ]);
});

test("a release run stops before the public stores unless production is ticked", () => {
  const [production = ""] = matches(
    read(".github/workflows/release.yml"),
    /^ {6}production:\n(?: {8}.*\n)+/gm,
  );
  expect(matches(production, /default: \w+/g)).toEqual(["default: false"]);
});

test("the public Play listing changes only when a person runs play-listing", () => {
  const workflow = read(".github/workflows/play-listing.yml");
  expect(matches(workflow, /^on:\n(?: {2}.*\n)+/gm)).toEqual(["on:\n  workflow_dispatch:\n"]);
});
