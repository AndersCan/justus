import { readFileSync } from "node:fs";
import { expect, test } from "vite-plus/test";
import { buildVersion } from "./build-version.ts";
import { parseTestCommit } from "./config.ts";

function read(name: string): string {
  return readFileSync(new URL(`../../.github/workflows/${name}`, import.meta.url), "utf8");
}

interface JobOptions {
  job: string;
}

/** The `if:` lines of one job in a workflow file, its steps included. */
function conditionsOf(workflow: string, options: JobOptions): string[] {
  const [, jobs = ""] = workflow.split("\njobs:\n");
  const texts = jobs.split(/^(?= {2}[\w-]+:$)/m);
  const job = texts.find((text) => text.startsWith(`  ${options.job}:\n`)) ?? "";
  return [...job.matchAll(/^ +if: (.+)$/gm)].map(([, condition]) => condition);
}

interface OrderOptions {
  texts: string[];
}

/** The texts a workflow has, in the order it has them. */
function orderIn(workflow: string, options: OrderOptions): string[] {
  const found = options.texts.filter((text) => workflow.includes(text));
  return found.toSorted((a, b) => workflow.indexOf(a) - workflow.indexOf(b));
}

function readPackage(): string {
  return '{ "version": "2.0.0" }';
}

test("a test build adds its commit to the version", () => {
  expect(buildVersion({ commit: "a3c89ba", readPackage })).toEqual("2.0.0+a3c89ba");
});

test("a release has the plain version", () => {
  expect(buildVersion({ readPackage })).toEqual("2.0.0");
});

test("an empty or missing test commit means a release", () => {
  expect([parseTestCommit(""), parseTestCommit()]).toEqual([undefined, undefined]);
});

test("a test commit that is no hash stops the build", () => {
  expect(() => parseTestCommit("main")).toThrow(
    new Error('JUSTUS_TEST_COMMIT must be a commit hash, got "main"'),
  );
});

test("a test build gets no tag, so the next one can have the same version", () => {
  expect(conditionsOf(read("release.yml"), { job: "tag" })).toEqual([
    "${{ !cancelled() && needs.preflight.result == 'success' && needs.android.result == 'success' && needs.testflight-status.result == 'success' && (needs.ios.result == 'success' || (needs.ios.result == 'skipped' && needs.testflight-status.outputs.passed == 'true')) && !inputs.test_build }}",
    "${{ inputs.hold_android }}",
  ]);
});

test("iOS submits only after both uploads, or after a passed TestFlight status, and only with production ticked", () => {
  expect(conditionsOf(read("release.yml"), { job: "ios-production" })).toEqual([
    "${{ !cancelled() && needs.preflight.result == 'success' && needs.android.result == 'success' && needs.testflight-status.result == 'success' && (needs.ios.result == 'success' || (needs.ios.result == 'skipped' && needs.testflight-status.outputs.passed == 'true')) && inputs.production }}",
  ]);
});

test("iOS submission does not depend on hold_android", () => {
  const job = jobTexts(read("release.yml")).get("ios-production") ?? "";
  const lines = job.split("\n").filter((line) => line.includes("hold_android"));
  expect(lines).toEqual([]);
});

test("hold_android is off by default", () => {
  const [, input = ""] = read("release.yml").split("      hold_android:\n");
  expect(/default: \w+/.exec(input)?.[0]).toEqual("default: false");
});

test("holding Android is refused without production", () => {
  const [, second] = conditionsOf(read("release.yml"), { job: "preflight" });
  expect(second).toEqual("${{ inputs.hold_android && !inputs.production }}");
});

test("the tag message is the version, then the Play version code on a second line", () => {
  const [step = ""] = (jobTexts(read("release.yml")).get("tag") ?? "").split(
    "      - name: Summarise",
  );
  const lines = step.split("\n").filter((line) => /message=|tag -a|=~|VERSION_CODE: /.test(line));
  expect(lines).toEqual([
    "          VERSION_CODE: ${{ needs.android.outputs.version_code }}",
    '          if ! [[ "$VERSION_CODE" =~ ^[0-9]+$ ]]; then',
    `          message="Release $VERSION"$'\\n'"Play version code $VERSION_CODE"`,
    '            tag -a "$tag" -m "$message" "$GITHUB_SHA"',
  ]);
});

test("iOS submits the build of this run, or else the build the passed TestFlight status names", () => {
  const job = jobTexts(read("release.yml")).get("ios-production") ?? "";
  const lines = job.split("\n").filter((line) => line.includes("build_number:"));
  expect(lines).toEqual([
    "      build_number: ${{ needs.ios.outputs.build_number || needs.testflight-status.outputs.build_number }}",
  ]);
});

test("Android promotes only after both uploads and the iOS submission, only with production ticked and not held", () => {
  expect(conditionsOf(read("release.yml"), { job: "android-production" })).toEqual([
    "${{ !cancelled() && needs.android.result == 'success' && needs.testflight-status.result == 'success' && (needs.ios.result == 'success' || (needs.ios.result == 'skipped' && needs.testflight-status.outputs.passed == 'true')) && needs.ios-production.result == 'success' && inputs.production && !inputs.hold_android }}",
  ]);
});

test("iOS upload is skipped only when the TestFlight status passed, and only then", () => {
  expect(conditionsOf(read("release.yml"), { job: "ios" })).toEqual([
    "${{ !cancelled() && needs.preflight.result == 'success' && needs.mac-status.result == 'success' && needs.testflight-status.result == 'success' && needs.testflight-status.outputs.passed != 'true' && (needs.mac.result == 'success' || (needs.mac.result == 'skipped' && needs.mac-status.outputs.passed == 'true')) }}",
  ]);
});

test("a job downstream of ios accepts a skipped ios only together with a passed TestFlight status", () => {
  const workflow = read("release.yml");
  const skipped = "needs.ios.result == 'skipped'";
  const passed = "needs.testflight-status.outputs.passed == 'true'";
  const downstream = downstreamOf(workflow, { job: "ios" });
  const accepting = downstream.filter((job) =>
    conditionsOf(workflow, { job }).some((condition) => condition.includes(skipped)),
  );
  const unguarded = downstream.flatMap((job) =>
    conditionsOf(workflow, { job }).filter(
      (condition) => condition.includes(skipped) && !condition.includes(passed),
    ),
  );
  expect(accepting.toSorted()).toEqual(["android-production", "ios-production", "tag"]);
  expect(unguarded).toEqual([]);
});

/** The jobs of release.yml by name, each with its text. */
function jobTexts(workflow: string): Map<string, string> {
  const [, jobs = ""] = workflow.split("\njobs:\n");
  const texts = new Map<string, string>();
  for (const text of jobs.split(/^(?= {2}[\w-]+:$)/m)) {
    const [, name = ""] = /^ {2}([\w-]+):$/m.exec(text) ?? [];
    if (name) texts.set(name, text);
  }
  return texts;
}

/** The jobs one job names in `needs:`. */
function needsOf(workflow: string, options: JobOptions): string[] {
  const text = jobTexts(workflow).get(options.job) ?? "";
  const [, list = ""] = /^ {4}needs: \[(.*)\]$/m.exec(text) ?? [];
  const names: string[] = [];
  for (const part of list.split(",")) {
    const name = part.trim();
    if (name) names.push(name);
  }
  return names;
}

/** The jobs that run after one job, directly or through another. */
function downstreamOf(workflow: string, options: JobOptions): string[] {
  const found = new Set<string>();
  for (let grew = true; grew;) {
    grew = false;
    for (const name of jobTexts(workflow).keys()) {
      const needs = needsOf(workflow, { job: name });
      if (found.has(name) || !needs.some((need) => need === options.job || found.has(need))) {
        continue;
      }
      found.add(name);
      grew = true;
    }
  }
  return [...found];
}

test("every job downstream of mac needs each direct need to succeed, and no cancel", () => {
  const workflow = read("release.yml");
  const downstream = downstreamOf(workflow, { job: "mac" });
  expect(downstream.toSorted()).toEqual(
    ["android", "ios", "android-production", "ios-production", "tag"].toSorted(),
  );
  for (const job of downstream) {
    const [condition = ""] = conditionsOf(workflow, { job });
    const required = ["!cancelled()"];
    for (const need of needsOf(workflow, { job })) {
      if (need !== "mac") required.push(`needs.${need}.result == 'success'`);
    }
    const missing = required.filter((part) => !condition.includes(part));
    expect(missing).toEqual([]);
  }
});

test("the hosted Mac runs only without a passed simulator status for this commit", () => {
  expect(conditionsOf(read("release.yml"), { job: "mac" })).toEqual([
    "${{ needs.mac-status.outputs.passed != 'true' }}",
  ]);
});

test("Android uploads only after a passed Mac test, never after a failure or a cancel", () => {
  const gate =
    "${{ !cancelled() && needs.preflight.result == 'success' && needs.mac-status.result == 'success' && (needs.mac.result == 'success' || (needs.mac.result == 'skipped' && needs.mac-status.outputs.passed == 'true')) }}";
  expect(conditionsOf(read("release.yml"), { job: "android" })).toEqual([gate]);
});

test("a test build with production ticked stops first", () => {
  const [first] = conditionsOf(read("release.yml"), { job: "preflight" });
  expect(first).toEqual("${{ inputs.test_build && inputs.production }}");
});

test("iOS submission waits for preflight, which refuses a test build with production", () => {
  expect(needsOf(read("release.yml"), { job: "ios-production" })).toEqual([
    "preflight",
    "testflight-status",
    "android",
    "ios",
  ]);
});

test("a release run is a test build only when test_build is ticked", () => {
  const [, input = ""] = read("release.yml").split("      test_build:\n");
  expect(/default: \w+/.exec(input)?.[0]).toEqual("default: false");
});

test("wait_for_statuses is off by default", () => {
  const [, input = ""] = read("release.yml").split("      wait_for_statuses:\n");
  expect(/default: \w+/.exec(input)?.[0]).toEqual("default: false");
});

test("both status jobs wait up to 100 minutes only with wait_for_statuses, else 5", () => {
  const jobs = jobTexts(read("release.yml"));
  for (const name of ["mac-status", "testflight-status"]) {
    const job = jobs.get(name) ?? "";
    expect(job.match(/^    timeout-minutes: (.+)$/m)?.[1]).toEqual(
      "${{ inputs.wait_for_statuses && 100 || 5 }}",
    );
  }
});

/** The `CONTEXT:` and `WAIT_FOR_STATUSES:` env lines of one job. */
function statusEnvOf(workflow: string, options: JobOptions): string[] {
  const job = jobTexts(workflow).get(options.job) ?? "";
  return job.split("\n").filter((line) => /^ +(CONTEXT|WAIT_FOR_STATUSES): /.test(line));
}

/** The entries of one job's `permissions:` block, up to the next key of the job. */
function permissionsOf(workflow: string, options: JobOptions): string[] {
  const job = jobTexts(workflow).get(options.job) ?? "";
  const [, block = ""] = job.split("    permissions:\n");
  const entries: string[] = [];
  for (const line of block.split("\n")) {
    if (!/^ {6}\S/.test(line)) break;
    entries.push(line);
  }
  return entries;
}

test("each status job reads its own context, with WAIT_FOR_STATUSES from the input", () => {
  const workflow = read("release.yml");
  expect(statusEnvOf(workflow, { job: "mac-status" })).toEqual([
    "          CONTEXT: mac/simulator",
    "          WAIT_FOR_STATUSES: ${{ inputs.wait_for_statuses }}",
  ]);
  expect(statusEnvOf(workflow, { job: "testflight-status" })).toEqual([
    "          CONTEXT: mac/testflight",
    "          WAIT_FOR_STATUSES: ${{ inputs.wait_for_statuses }}",
  ]);
});

test("each status job runs the shared commit-status script", () => {
  const jobs = jobTexts(read("release.yml"));
  for (const name of ["mac-status", "testflight-status"]) {
    const runs = (jobs.get(name) ?? "")
      .split("\n")
      .filter((line) => line.includes("commit-status.ts"));
    expect(runs).toEqual(["        run: node scripts/release-testflight/commit-status.ts"]);
  }
});

test("android does not need testflight-status", () => {
  expect(needsOf(read("release.yml"), { job: "android" })).toEqual([
    "preflight",
    "mac-status",
    "mac",
  ]);
});

test("both status jobs have exactly contents: read and statuses: read", () => {
  const workflow = read("release.yml");
  for (const job of ["mac-status", "testflight-status"]) {
    expect(permissionsOf(workflow, { job })).toEqual([
      "      contents: read",
      "      statuses: read",
    ]);
  }
});

const nextVersion = [
  "pnpm exec bumpy version",
  'echo "JUSTUS_TEST_COMMIT=${GITHUB_SHA:0:7}" >> "$GITHUB_ENV"',
];

test("Android gets the next version after its tests and before its build", () => {
  const texts = ["vp run -r test", ...nextVersion, "check-release-version.ts", "fastlane internal"];
  expect(orderIn(read("release-android.yml"), { texts })).toEqual(texts);
});

test("iOS gets the next version before its build", () => {
  const texts = [...nextVersion, "build-ios.ts", "fastlane beta"];
  expect(orderIn(read("release-ios.yml"), { texts })).toEqual(texts);
});

function readLanes(app: string): string {
  return readFileSync(new URL(`../../apps/${app}/fastlane/Fastfile`, import.meta.url), "utf8");
}

test("a build whose note says it is a test build is never made public", () => {
  const named = 'TEST_BUILD_NOTE = "Test build of"';
  const android = readLanes("android");
  const [, promote = ""] = android.split("  lane :promote do");
  const refused = ["refuse_test_build(from: from", "upload_to_play_store("];
  const written = [named, 'note = "#{TEST_BUILD_NOTE} '];
  expect(orderIn(android, { texts: written })).toEqual(written);
  expect(orderIn(promote, { texts: refused.toReversed() })).toEqual(refused);

  const ios = readLanes("ios");
  const [, submit = ""] = ios.split("  lane :submit do");
  const stopped = ["start_with?(TEST_BUILD_NOTE)", "upload_to_app_store("];
  const noted = [named, 'changelog: "#{TEST_BUILD_NOTE} '];
  expect(orderIn(ios, { texts: noted })).toEqual(noted);
  expect(orderIn(submit, { texts: stopped.toReversed() })).toEqual(stopped);
});

/** The trimmed lines of a text that match a pattern, in order. */
function linesMatching(text: string, pattern: RegExp): string[] {
  const found: string[] = [];
  for (const line of text.split("\n")) {
    if (pattern.test(line)) found.push(line.trim());
  }
  return found;
}

test("go-live runs by hand only, from a tag v<x.y.z>", () => {
  const workflow = read("go-live.yml");
  const [triggers = ""] = workflow.split("\non:\n")[1]?.split("\n\n") ?? [];
  expect(linesMatching(triggers, /^ {2}\w/)).toEqual(["workflow_dispatch:"]);
  const check = jobTexts(workflow).get("check") ?? "";
  expect(linesMatching(check, /^ *if \[/)).toEqual([
    'if [ "$REF_TYPE" != "tag" ]; then',
    'if [[ ! "$REF_NAME" =~ ^v([0-9]+\\.[0-9]+\\.[0-9]+)$ ]]; then',
  ]);
});

test("go-live releases iOS before it promotes Android", () => {
  const workflow = read("go-live.yml");
  expect(needsOf(workflow, { job: "android" })).toEqual(["check", "ios"]);
  expect(conditionsOf(workflow, { job: "android" })).toEqual([
    "${{ needs.ios.result == 'success' && !inputs.dry_run }}",
  ]);
});

test("go-live promotes Android to 100% with promote-android, secrets inherited", () => {
  const android = jobTexts(read("go-live.yml")).get("android") ?? "";
  const wanted = [
    "uses: ./.github/workflows/promote-android.yml",
    "action: promote",
    'rollout: "1"',
    "secrets: inherit",
  ];
  expect(orderIn(android, { texts: wanted })).toEqual(wanted);
});

test("go-live reads the Play version code from the tag message and passes dry_run to the lane", () => {
  const workflow = read("go-live.yml");
  const check = jobTexts(workflow).get("check") ?? "";
  expect(linesMatching(check, /git fetch|^ *message=|^ *code=/)).toEqual([
    'git fetch --quiet --force --no-tags origin "refs/tags/$REF_NAME:refs/tags/$REF_NAME"',
    'message="$(git for-each-ref --format=\'%(contents)\' "refs/tags/$REF_NAME")"',
    "code=\"$(printf '%s\\n' \"$message\" | sed -n 's/^Play version code //p')\"",
  ]);
  const ios = jobTexts(workflow).get("ios") ?? "";
  expect(linesMatching(ios, /dry_run:/)).toEqual([
    'run: bundle exec fastlane go_live version_name:"$VERSION_NAME" dry_run:"$DRY_RUN"',
  ]);
});

test("go-live's check job hands on outputs that its steps really write", () => {
  const check = jobTexts(read("go-live.yml")).get("check") ?? "";
  const outputs = [...check.matchAll(/^ {6}(\w+): \$\{\{ steps\.(\w+)\.outputs\.(\w+) \}\}$/gm)];
  expect(outputs.map(([, name]) => name)).toEqual(["version", "version_code"]);
  const steps = check.split("      - name: ");
  const written = outputs.map(([, , id, output]) => {
    const step = steps.find((text) => text.includes(`        id: ${id}\n`)) ?? "";
    return step.includes(`echo "${output}=`);
  });
  expect(written).toEqual([true, true]);
});

test("go-live pins its actions to the same SHAs as submit-ios and runs one at a time", () => {
  const workflow = read("go-live.yml");
  const uses = [...workflow.matchAll(/uses: (\S+)/g)].map(([, ref = ""]) => ref);
  const pinned = [...read("submit-ios.yml").matchAll(/uses: (\S+)/g)].map(([, ref = ""]) => ref);
  expect(uses.filter((ref) => !ref.startsWith("./"))).toEqual([pinned[0], pinned[0], pinned[1]]);
  const [, concurrency = ""] = workflow.split("\nconcurrency:\n");
  expect(concurrency.split("\n\n")[0]).toEqual("  group: go-live\n  cancel-in-progress: false");
});
